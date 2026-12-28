#include <stdint.h>

void* memcpy(void* dst, const void* src, __SIZE_TYPE__ n) {
    unsigned char* d = (unsigned char*)dst;
    const unsigned char* s = (const unsigned char*)src;
    for (__SIZE_TYPE__ i = 0; i < n; i++) {
        d[i] = s[i];
    }
    return dst;
}

void* memset(void* dst, int v, __SIZE_TYPE__ n) {
    unsigned char* d = (unsigned char*)dst;
    unsigned char val = (unsigned char)v;
    for (__SIZE_TYPE__ i = 0; i < n; i++) {
        d[i] = val;
    }
    return dst;
}

#define MAX_CHIPS 256
#define STRIDE 14

// Physics-native acoustic event queue (4 floats per event):
// [0:kind, 1:impulse, 2:panX, 3:meta]
// kind: 1 = CHIP_CHIP (clack), 2 = CHIP_FELT (damped landing), 3 = CHIP_RAIL (cushion bump)
#define MAX_AUDIO_EVENTS 32
#define AUDIO_STRIDE 4
#define AUDIO_EVT_CHIP_CHIP 1.0f
#define AUDIO_EVT_CHIP_FELT 2.0f
#define AUDIO_EVT_CHIP_RAIL 3.0f

#define GROUP_POT_TAG 0.0f
#define GROUP_STAGING_TAG 1.0f
#define GROUP_RACK_TAG 2.0f

// Per-chip state (14 floats = 56 bytes, zero-copy read by Three.js):
// [0:x, 1:y, 2:z, 3:vx, 4:vy, 5:vz,
//  6:rotX, 7:rotY, 8:rotZ,
//  9:omegaX, 10:omegaY, 11:omegaZ,
//  12:denomIdx, 13:groupTag]
static float chip_state[MAX_CHIPS * STRIDE];
static uint8_t chip_sleeping[MAX_CHIPS];
// Support bitmask for persistent-contact tracking: 0=airborne, 1=felt, 2=chip
static uint8_t chip_was_supported[MAX_CHIPS];
static uint8_t chip_supported_now[MAX_CHIPS];

// Local offsets for finger-pushed GROUP_STAGING chips (kinematic spring target)
static float staging_off_x[MAX_CHIPS];
static float staging_off_y[MAX_CHIPS];
static float staging_off_z[MAX_CHIPS];
static float staging_target_x = 0.0f;
static float staging_target_z = 1.10f;
static uint32_t staging_active = 0;

// Soft pot-basin corral (keeps GROUP_POT clustered behind the center bet line z=+0.52
// and cleanly visible inside a 390px portrait viewport while staying 100% physical!)
static float pot_basin_cx = 0.0f;
static float pot_basin_cz = -0.18f;
static float pot_basin_rx = 0.78f;
static float pot_basin_rz = 0.44f;
static uint32_t pot_basin_enabled = 1;

// Physics-native audio output buffers (single source of truth for SoundEngine)
static float audio_events[MAX_AUDIO_EVENTS * AUDIO_STRIDE];
static uint32_t audio_event_count = 0;
static float felt_slide_energy = 0.0f;
static float last_impact_energy = 0.0f;

static uint32_t chip_count = 0;
static uint32_t rng_state = 0x9E3779B9u;

// Externalized tunable physics parameters (driven per ChipSkin material profile)
static float p_gravity = -16.8f;
static float p_felt_friction = 0.86f;
static float p_bounce = 0.17f;
static float p_chip_radius = 0.205f;
static float p_chip_height = 0.044f;

static float fast_rand(void) {
    rng_state ^= rng_state << 13;
    rng_state ^= rng_state >> 17;
    rng_state ^= rng_state << 5;
    return (float)(rng_state & 0xFFFFu) / 65535.0f;
}

static float fast_sqrt(float x) {
    if (x <= 0.0f) return 0.0f;
    float g = x * 0.5f + 0.5f;
    for (int k = 0; k < 5; k++) {
        g = 0.5f * (g + x / g);
    }
    return g;
}

static float clampf(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static float deterministic_yaw(float y, float denom_idx, float group_tag) {
    int32_t layer_id = (int32_t)(y * 23.0f + 0.5f);
    uint32_t h = ((uint32_t)layer_id * 73856093u) ^
                 ((uint32_t)(int32_t)denom_idx * 19349663u) ^
                 ((uint32_t)(int32_t)group_tag * 83492791u);
    h ^= h >> 13;
    h *= 0x5bd1e995u;
    h ^= h >> 15;
    return ((float)(h & 0x3FFu) / 1023.0f - 0.5f) * 0.44f;
}

static void emit_audio_event(float kind, float impulse, float x_pos, float meta) {
    if (impulse > last_impact_energy) {
        last_impact_energy = impulse;
    }
    if (audio_event_count < MAX_AUDIO_EVENTS) {
        uint32_t idx = audio_event_count * AUDIO_STRIDE;
        audio_events[idx + 0] = kind;
        audio_events[idx + 1] = impulse;
        audio_events[idx + 2] = clampf(x_pos / 2.2f, -1.0f, 1.0f);
        audio_events[idx + 3] = meta;
        audio_event_count++;
        return;
    }
    // If full in a huge burst, replace the weakest event so strongest impacts are never lost
    uint32_t min_idx = 0;
    float min_imp = audio_events[1];
    for (uint32_t e = 1; e < MAX_AUDIO_EVENTS; e++) {
        float imp = audio_events[e * AUDIO_STRIDE + 1];
        if (imp < min_imp) {
            min_imp = imp;
            min_idx = e;
        }
    }
    if (impulse > min_imp) {
        uint32_t idx = min_idx * AUDIO_STRIDE;
        audio_events[idx + 0] = kind;
        audio_events[idx + 1] = impulse;
        audio_events[idx + 2] = clampf(x_pos / 2.2f, -1.0f, 1.0f);
        audio_events[idx + 3] = meta;
    }
}

__attribute__((export_name("get_state_ptr")))
float* get_state_ptr(void) {
    return chip_state;
}

__attribute__((export_name("get_stride")))
uint32_t get_stride(void) {
    return STRIDE;
}

__attribute__((export_name("get_chip_count")))
uint32_t get_chip_count(void) {
    return chip_count;
}

__attribute__((export_name("get_audio_events_ptr")))
float* get_audio_events_ptr(void) {
    return audio_events;
}

__attribute__((export_name("get_audio_event_count")))
uint32_t get_audio_event_count(void) {
    return audio_event_count;
}

__attribute__((export_name("clear_audio_events")))
void clear_audio_events(void) {
    audio_event_count = 0;
    last_impact_energy = 0.0f;
}

__attribute__((export_name("get_felt_slide_energy")))
float get_felt_slide_energy(void) {
    return felt_slide_energy;
}

__attribute__((export_name("set_params")))
void set_params(float gravity, float friction, float bounce) {
    p_gravity = gravity;
    p_felt_friction = friction;
    p_bounce = bounce;
}

__attribute__((export_name("set_pot_basin")))
void set_pot_basin(float cx, float cz, float rx, float rz, uint32_t enabled) {
    pot_basin_cx = cx;
    pot_basin_cz = cz;
    pot_basin_rx = rx > 0.25f ? rx : 0.25f;
    pot_basin_rz = rz > 0.25f ? rz : 0.25f;
    pot_basin_enabled = enabled;
}

__attribute__((export_name("reset_chips")))
void reset_chips(void) {
    chip_count = 0;
    staging_active = 0;
    pot_basin_enabled = 1;
    audio_event_count = 0;
    felt_slide_energy = 0.0f;
    last_impact_energy = 0.0f;
}

__attribute__((export_name("spawn_chip")))
int32_t spawn_chip(float x, float y, float z, float denom_idx, float group_tag) {
    if (chip_count >= MAX_CHIPS) return -1;
    uint32_t i = chip_count * STRIDE;
    chip_state[i + 0] = x;
    chip_state[i + 1] = y;
    chip_state[i + 2] = z;
    chip_state[i + 3] = 0.0f;
    chip_state[i + 4] = 0.0f;
    chip_state[i + 5] = 0.0f;
    chip_state[i + 6] = 0.0f;
    chip_state[i + 7] = deterministic_yaw(y, denom_idx, group_tag);
    chip_state[i + 8] = 0.0f;
    chip_state[i + 9] = 0.0f;
    chip_state[i + 10] = 0.0f;
    chip_state[i + 11] = 0.0f;
    chip_state[i + 12] = denom_idx;
    chip_state[i + 13] = group_tag;
    staging_off_x[chip_count] = 0.0f;
    staging_off_y[chip_count] = y;
    staging_off_z[chip_count] = 0.0f;
    // Static spawned chips start cleanly supported and asleep (zero phantom sound)
    chip_sleeping[chip_count] = 1;
    chip_was_supported[chip_count] = (y <= p_chip_height * 0.75f) ? 1 : 2;
    chip_supported_now[chip_count] = chip_was_supported[chip_count];
    chip_count++;
    return (int32_t)(chip_count - 1);
}

/**
 * Spawns a finger-pushed staging chip with local stack offset relative to (staging_target_x, staging_target_z).
 * If drop_from_above != 0, spawns slightly above its target layer so it physically lands with a real clack!
 */
__attribute__((export_name("spawn_staging_chip")))
int32_t spawn_staging_chip(
    float off_x, float layer_y, float off_z,
    float denom_idx, uint32_t drop_from_above
) {
    if (chip_count >= MAX_CHIPS) return -1;
    float spawn_y = drop_from_above ? (layer_y + 0.085f) : layer_y;
    int32_t idx = spawn_chip(
        staging_target_x + off_x,
        spawn_y,
        staging_target_z + off_z,
        denom_idx,
        GROUP_STAGING_TAG
    );
    if (idx < 0) return -1;
    staging_off_x[idx] = off_x;
    staging_off_y[idx] = layer_y;
    staging_off_z[idx] = off_z;
    chip_sleeping[idx] = 0;
    if (drop_from_above) {
        uint32_t i = (uint32_t)idx * STRIDE;
        chip_state[i + 4] = -1.35f;
        chip_was_supported[idx] = 0;
        chip_supported_now[idx] = 0;
    }
    return idx;
}

/**
 * Updates the finger-pushed raise target continuously so GROUP_STAGING glides physically
 * across the felt and pushes pot chips out of the way in real time (zero penetration!).
 */
__attribute__((export_name("set_staging_target")))
void set_staging_target(float tx, float tz, uint32_t active) {
    staging_target_x = tx;
    staging_target_z = tz;
    staging_active = active;
    if (active) {
        for (uint32_t c = 0; c < chip_count; c++) {
            uint32_t i = c * STRIDE;
            if (chip_state[i + 13] == GROUP_STAGING_TAG) {
                chip_sleeping[c] = 0;
            }
        }
    }
}

__attribute__((export_name("launch_chip")))
int32_t launch_chip(
    float x, float y, float z,
    float vx, float vy, float vz,
    float denom_idx, float group_tag
) {
    int32_t idx = spawn_chip(x, y, z, denom_idx, group_tag);
    if (idx < 0) return -1;
    uint32_t i = (uint32_t)idx * STRIDE;
    chip_state[i + 3] = vx;
    chip_state[i + 4] = vy;
    chip_state[i + 5] = vz;
    chip_state[i + 6] = (fast_rand() - 0.5f) * 0.28f;
    chip_state[i + 8] = (fast_rand() - 0.5f) * 0.28f;
    chip_state[i + 9] = (fast_rand() - 0.5f) * 3.0f;
    chip_state[i + 10] = (fast_rand() - 0.5f) * 4.2f;
    chip_state[i + 11] = (fast_rand() - 0.5f) * 3.0f;
    chip_sleeping[idx] = 0;
    chip_was_supported[idx] = 0;
    chip_supported_now[idx] = 0;
    return idx;
}

__attribute__((export_name("glide_group_to")))
void glide_group_to(float from_tag, float to_tag, float tx, float tz, float power, uint32_t avalanche) {
    if (from_tag == GROUP_STAGING_TAG) {
        staging_active = 0;
    }
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        if (chip_state[i + 13] == from_tag) {
            float dx = tx - chip_state[i + 0];
            float dz = tz - chip_state[i + 2];
            float height_factor = clampf(chip_state[i + 1] * 2.4f, 0.0f, 1.0f);
            float spread_x = (fast_rand() - 0.5f) * (avalanche ? 0.68f : 0.20f);
            float spread_z = (fast_rand() - 0.5f) * (avalanche ? 0.46f : 0.18f);

            float top_boost = 1.0f + height_factor * (avalanche ? 0.18f : 0.07f);
            chip_state[i + 3] = clampf((dx + spread_x) * power * top_boost, -4.6f, 4.6f);
            chip_state[i + 4] = avalanche
                ? (0.85f + fast_rand() * 1.25f + height_factor * 0.35f)
                : (0.18f + fast_rand() * 0.24f + height_factor * 0.09f);
            chip_state[i + 5] = clampf((dz + spread_z) * power * top_boost, -5.2f, 5.2f);

            chip_state[i + 6] = (fast_rand() - 0.5f) * (avalanche ? 0.60f : 0.10f);
            chip_state[i + 8] = (fast_rand() - 0.5f) * (avalanche ? 0.60f : 0.10f);
            chip_state[i + 9] = (fast_rand() - 0.5f) * (avalanche ? 4.8f : 1.4f);
            chip_state[i + 10] = (fast_rand() - 0.5f) * (avalanche ? 5.2f : 1.5f);
            chip_state[i + 11] = (fast_rand() - 0.5f) * (avalanche ? 4.8f : 1.4f);
            chip_state[i + 13] = to_tag;
            chip_sleeping[c] = 0;
            chip_was_supported[c] = 0;
        }
    }
}

__attribute__((export_name("shuffle_group")))
void shuffle_group(float group_tag) {
    uint32_t seq = 0;
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        if (chip_state[i + 13] == group_tag) {
            float wave = (float)(seq % 5) * 0.26f;
            float side = (seq & 1u) ? 1.0f : -1.0f;
            chip_state[i + 4] = 1.75f + wave + fast_rand() * 0.45f;
            chip_state[i + 3] += side * (0.06f + fast_rand() * 0.06f);
            chip_state[i + 5] += (fast_rand() - 0.5f) * 0.09f;
            chip_state[i + 9] = side * (2.0f + fast_rand() * 1.4f);
            chip_state[i + 10] = (fast_rand() - 0.5f) * 3.2f;
            chip_state[i + 11] = -side * (1.8f + fast_rand() * 1.3f);
            chip_sleeping[c] = 0;
            chip_was_supported[c] = 0;
            seq++;
        }
    }
}

__attribute__((export_name("clear_group")))
void clear_group(float tag) {
    if (tag == GROUP_STAGING_TAG) {
        staging_active = 0;
    }
    uint32_t write_idx = 0;
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t ri = c * STRIDE;
        if (chip_state[ri + 13] != tag) {
            if (write_idx != c) {
                uint32_t wi = write_idx * STRIDE;
                for (uint32_t k = 0; k < STRIDE; k++) {
                    chip_state[wi + k] = chip_state[ri + k];
                }
                chip_sleeping[write_idx] = chip_sleeping[c];
                chip_was_supported[write_idx] = chip_was_supported[c];
                chip_supported_now[write_idx] = chip_supported_now[c];
                staging_off_x[write_idx] = staging_off_x[c];
                staging_off_y[write_idx] = staging_off_y[c];
                staging_off_z[write_idx] = staging_off_z[c];
            }
            write_idx++;
        }
    }
    chip_count = write_idx;
}

__attribute__((export_name("step_physics")))
uint32_t step_physics(float dt) {
    if (dt > 0.05f) dt = 0.05f;
    if (dt < 0.001f) dt = 0.016f;
    const float half_h = p_chip_height * 0.5f;
    const float min_dist = p_chip_radius * 1.98f;
    const float min_dist_sq = min_dist * min_dist;
    // Audible impact threshold for fresh airborne->contact landings
    const float min_landing_speed = 0.72f;
    const float min_lateral_speed = 0.55f;

    uint32_t active = 0;
    audio_event_count = 0;
    last_impact_energy = 0.0f;
    felt_slide_energy = 0.0f;

    // 1. Integrate awake chips (and spring-drive finger-pushed GROUP_STAGING chips!)
    for (uint32_t c = 0; c < chip_count; c++) {
        chip_supported_now[c] = 0;
        if (chip_sleeping[c]) {
            chip_supported_now[c] = chip_was_supported[c];
            continue;
        }
        uint32_t i = c * STRIDE;
        float x = chip_state[i + 0];
        float y = chip_state[i + 1];
        float z = chip_state[i + 2];
        float vx = chip_state[i + 3];
        float vy = chip_state[i + 4];
        float vz = chip_state[i + 5];
        float rx = chip_state[i + 6];
        float ry = chip_state[i + 7];
        float rz = chip_state[i + 8];
        float wx = chip_state[i + 9];
        float wy = chip_state[i + 10];
        float wz = chip_state[i + 11];
        float tag = chip_state[i + 13];

        if (staging_active && tag == GROUP_STAGING_TAG) {
            // Finger-pushed kinematic spring controller: glides smoothly across felt, NEVER teleports!
            float goal_x = staging_target_x + staging_off_x[c];
            float goal_y = staging_off_y[c];
            float goal_z = staging_target_z + staging_off_z[c];

            vx = clampf((goal_x - x) * 24.0f, -7.2f, 7.2f);
            vz = clampf((goal_z - z) * 24.0f, -7.2f, 7.2f);
            x += vx * dt;
            z += vz * dt;

            // Vertical settling for newly added chips dropping onto the staging barrel
            if (y > goal_y + 0.002f || vy < -0.05f) {
                vy += p_gravity * dt;
                y += vy * dt;
                if (y <= goal_y) {
                    if (chip_was_supported[c] == 0 && vy < -min_landing_speed) {
                        float layer = goal_y / p_chip_height;
                        float kind = (goal_y <= half_h + 0.01f) ? AUDIO_EVT_CHIP_FELT : AUDIO_EVT_CHIP_CHIP;
                        emit_audio_event(kind, -vy, x, layer);
                    }
                    y = goal_y;
                    vy = 0.0f;
                    chip_supported_now[c] = (goal_y <= half_h + 0.01f) ? 1 : 2;
                }
            } else {
                y = goal_y;
                vy = 0.0f;
                chip_supported_now[c] = (goal_y <= half_h + 0.01f) ? 1 : 2;
            }

            // Keep staging stack flat & steady under finger control
            rx *= 0.72f;
            rz *= 0.72f;
            wx = 0.0f;
            wy = 0.0f;
            wz = 0.0f;

            if (y <= half_h + 0.012f) {
                float slide_spd = fast_sqrt(vx * vx + vz * vz);
                if (slide_spd > 0.14f) {
                    felt_slide_energy += slide_spd * 0.45f;
                }
            }
        } else {
            // Free rigid-body integration
            vy += p_gravity * dt;
            x += vx * dt;
            y += vy * dt;
            z += vz * dt;

            rx = clampf(rx + wx * dt, -1.25f, 1.25f);
            ry += wy * dt;
            rz = clampf(rz + wz * dt, -1.25f, 1.25f);

            wx *= 0.96f;
            wy *= 0.97f;
            wz *= 0.96f;

            // Felt surface collision
            float tilt_lift = (rx < 0.0f ? -rx : rx) + (rz < 0.0f ? -rz : rz);
            float floor_y = half_h + clampf(tilt_lift * p_chip_radius * 0.30f, 0.0f, 0.05f);

            if (y <= floor_y) {
                chip_supported_now[c] = 1;
                // Only emit felt landing sound when transitioning from airborne OR hard bounce!
                if (vy < -min_landing_speed && (chip_was_supported[c] == 0 || vy < -1.35f)) {
                    float impact = -vy;
                    emit_audio_event(AUDIO_EVT_CHIP_FELT, impact, x, 0.0f);
                    vy = -vy * p_bounce;
                    wx = -rx * 7.5f + (fast_rand() - 0.5f) * impact * 0.50f;
                    wz = -rz * 7.5f + (fast_rand() - 0.5f) * impact * 0.50f;
                    wy *= 0.80f;
                } else {
                    vy = 0.0f;
                    wx = (wx - rx * 24.0f * dt) * 0.72f;
                    wz = (wz - rz * 24.0f * dt) * 0.72f;
                    rx *= 0.75f;
                    rz *= 0.75f;
                    wy *= p_felt_friction;
                }
                y = floor_y;
                vx *= p_felt_friction;
                vz *= p_felt_friction;

                float slide_spd = fast_sqrt(vx * vx + vz * vz);
                if (slide_spd > 0.16f) {
                    felt_slide_energy += slide_spd * 0.35f;
                }
            }

            // Soft pot-basin physics: keeps committed GROUP_POT chips clustered naturally
            // behind the middle betting line and inside the portrait screen without artificial teleporting!
            if (pot_basin_enabled && tag == GROUP_POT_TAG) {
                float pdx = x - pot_basin_cx;
                float pdz = z - pot_basin_cz;
                float ex = pdx / pot_basin_rx;
                float ez = pdz / pot_basin_rz;
                float er2 = ex * ex + ez * ez;
                float spd_xz_sq = vx * vx + vz * vz;

                // Gentle inward basin pull while moving/airborne outside core so chips form a cohesive mound
                if (er2 > 0.55f && (spd_xz_sq > 0.045f || y > half_h + 0.015f)) {
                    float excess = clampf(er2 - 0.55f, 0.0f, 3.0f);
                    vx -= ex * excess * 3.8f * dt;
                    vz -= ez * excess * 4.4f * dt;
                    if (y <= floor_y + 0.01f) {
                        vx *= 0.90f;
                        vz *= 0.90f;
                    }
                }

                // Directional soft corral: lets incoming bets fly in freely, while stopping
                // committed pot chips from spilling back across the betting line or offscreen!
                float pot_max_z = pot_basin_cz + pot_basin_rz;          // default +0.26 (behind bet line +0.52)
                float pot_min_z = pot_basin_cz - pot_basin_rz - 0.14f;  // default -0.76
                float pot_max_x = pot_basin_rx + 0.14f;                 // default +/-0.92 (inside 390px view)

                if (z > pot_max_z && vz > -0.15f) {
                    float over = z - pot_max_z;
                    if (vz > 0.0f) vz *= -0.20f;
                    vz -= clampf(over * 4.2f, 0.30f, 2.2f) * (dt * 12.0f);
                    vx *= 0.88f;
                }
                if (z < pot_min_z && vz < 0.15f) {
                    float over = pot_min_z - z;
                    if (vz < 0.0f) vz *= -0.20f;
                    vz += clampf(over * 4.2f, 0.30f, 2.2f) * (dt * 12.0f);
                    vx *= 0.88f;
                }
                if (x > pot_max_x && vx > -0.15f) {
                    float over = x - pot_max_x;
                    if (vx > 0.0f) vx *= -0.22f;
                    vx -= clampf(over * 4.2f, 0.30f, 2.2f) * (dt * 12.0f);
                    vz *= 0.90f;
                } else if (x < -pot_max_x && vx < 0.15f) {
                    float over = -pot_max_x - x;
                    if (vx < 0.0f) vx *= -0.22f;
                    vx += clampf(over * 4.2f, 0.30f, 2.2f) * (dt * 12.0f);
                    vz *= 0.90f;
                }
            }
        }

        // Elliptical inner table rail cushion bounce
        float nx = x / 2.12f;
        float nz = z / 2.92f;
        float r2 = nx * nx + nz * nz;
        if (r2 > 1.0f) {
            float inv = 1.0f / fast_sqrt(r2);
            float pre_rail_spd = fast_sqrt(vx * vx + vz * vz);
            x *= inv;
            z *= inv;
            vx *= -0.38f;
            vz *= -0.38f;
            wy += (vx - vz) * 0.9f;
            if (pre_rail_spd > 0.95f) {
                emit_audio_event(AUDIO_EVT_CHIP_RAIL, pre_rail_spd * 0.65f, x, 0.0f);
            }
        }

        chip_state[i + 0] = x;
        chip_state[i + 1] = y;
        chip_state[i + 2] = z;
        chip_state[i + 3] = vx;
        chip_state[i + 4] = vy;
        chip_state[i + 5] = vz;
        chip_state[i + 6] = rx;
        chip_state[i + 7] = ry;
        chip_state[i + 8] = rz;
        chip_state[i + 9] = wx;
        chip_state[i + 10] = wy;
        chip_state[i + 11] = wz;
    }

    // 2. Pairwise rigid-body stacking & lateral collision (2 passes for crisp zero-penetration!)
    for (int pass = 0; pass < 2; pass++) {
        for (uint32_t a = 0; a < chip_count; a++) {
            uint32_t ia = a * STRIDE;
            float tag_a = chip_state[ia + 13];
            for (uint32_t b = a + 1; b < chip_count; b++) {
                if (chip_sleeping[a] && chip_sleeping[b]) continue;
                uint32_t ib = b * STRIDE;
                float tag_b = chip_state[ib + 13];

                // Active finger-pushed staging stack does not disturb player's own held rack
                if (staging_active &&
                    ((tag_a == GROUP_STAGING_TAG && tag_b == GROUP_RACK_TAG) ||
                     (tag_b == GROUP_STAGING_TAG && tag_a == GROUP_RACK_TAG))) {
                    continue;
                }

                float dx = chip_state[ib + 0] - chip_state[ia + 0];
                float dz = chip_state[ib + 2] - chip_state[ia + 2];
                float dist_sq = dx * dx + dz * dz;

                if (dist_sq < min_dist_sq) {
                    float dy = chip_state[ib + 1] - chip_state[ia + 1];
                    float abs_dy = dy < 0.0f ? -dy : dy;

                    // Same-group staging chips are cleanly positioned by stack offset; skip fighting each other
                    if (staging_active && tag_a == GROUP_STAGING_TAG && tag_b == GROUP_STAGING_TAG) {
                        continue;
                    }

                    // Active finger-pushed staging stack colliding laterally against pot chips -> PUSH POT CHIPS!
                    uint32_t a_is_pusher = (staging_active && tag_a == GROUP_STAGING_TAG) ? 1u : 0u;
                    uint32_t b_is_pusher = (staging_active && tag_b == GROUP_STAGING_TAG) ? 1u : 0u;

                    // Natural piling: slightly wider stacking capture for airborne chips landing into the pot
                    float stack_cap_sq = p_chip_radius * p_chip_radius *
                        ((tag_a == GROUP_POT_TAG && tag_b == GROUP_POT_TAG) ? 1.12f : 0.92f);

                    if (!a_is_pusher && !b_is_pusher &&
                        dist_sq < stack_cap_sq && abs_dy < p_chip_height) {
                        // Vertical stacking between free chips
                        uint32_t upper = (chip_state[ib + 1] >= chip_state[ia + 1]) ? b : a;
                        uint32_t lower = (upper == b) ? a : b;
                        uint32_t iu = upper * STRIDE;
                        uint32_t il = lower * STRIDE;

                        float rel_vy = chip_state[iu + 4] - chip_state[il + 4];
                        chip_state[iu + 1] = chip_state[il + 1] + p_chip_height;
                        chip_supported_now[upper] = 2;

                        // Emit real chip-on-chip clack ONLY on fresh airborne->chip contact (NEVER while resting!)
                        if (pass == 0 && chip_was_supported[upper] == 0 && rel_vy < -min_landing_speed) {
                            float layer = chip_state[iu + 1] / p_chip_height;
                            emit_audio_event(AUDIO_EVT_CHIP_CHIP, -rel_vy, chip_state[iu + 0], layer);
                        }
                        if (chip_state[iu + 4] < 0.0f) chip_state[iu + 4] = 0.0f;

                        chip_state[iu + 3] *= 0.72f;
                        chip_state[iu + 5] *= 0.72f;
                        chip_state[iu + 6] *= 0.68f;
                        chip_state[iu + 8] *= 0.68f;
                        chip_state[iu + 9] *= 0.62f;
                        chip_state[iu + 10] *= 0.70f;
                        chip_state[iu + 11] *= 0.62f;
                    } else if (abs_dy < p_chip_height * 0.94f) {
                        // Lateral rigid-body collision! (Also resolves staging-vs-pot cleanly with ZERO penetration!)
                        float dist = fast_sqrt(dist_sq + 0.00001f);
                        float nx_c = (dist > 0.002f) ? (dx / dist) : 1.0f;
                        float nz_c = (dist > 0.002f) ? (dz / dist) : 0.0f;
                        float overlap = min_dist - dist;
                        if (overlap > 0.0f) {
                            float share_a = a_is_pusher ? 0.05f : (b_is_pusher ? 0.95f : 0.48f);
                            float share_b = b_is_pusher ? 0.05f : (a_is_pusher ? 0.95f : 0.48f);
                            chip_state[ia + 0] -= nx_c * overlap * share_a;
                            chip_state[ia + 2] -= nz_c * overlap * share_a;
                            chip_state[ib + 0] += nx_c * overlap * share_b;
                            chip_state[ib + 2] += nz_c * overlap * share_b;

                            // Wake bumped pot chips immediately so they glide & stack physically!
                            if (a_is_pusher) chip_sleeping[b] = 0;
                            if (b_is_pusher) chip_sleeping[a] = 0;

                            // Also wake any chips sitting directly above the bumped chip so towers move together!
                            if (pass == 0 && (a_is_pusher || b_is_pusher)) {
                                uint32_t pushed = a_is_pusher ? b : a;
                                float px = chip_state[pushed * STRIDE + 0];
                                float pz = chip_state[pushed * STRIDE + 2];
                                float ptag = chip_state[pushed * STRIDE + 13];
                                for (uint32_t k = 0; k < chip_count; k++) {
                                    if (k == pushed || chip_state[k * STRIDE + 13] != ptag) continue;
                                    float kdx = chip_state[k * STRIDE + 0] - px;
                                    float kdz = chip_state[k * STRIDE + 2] - pz;
                                    if (kdx * kdx + kdz * kdz < min_dist_sq) {
                                        chip_sleeping[k] = 0;
                                    }
                                }
                            }
                        }

                        if (pass == 0) {
                            float rvx = chip_state[ib + 3] - chip_state[ia + 3];
                            float rvz = chip_state[ib + 5] - chip_state[ia + 5];
                            float vn = rvx * nx_c + rvz * nz_c;
                            if (vn < 0.0f) {
                                // Damped pot-pot restitution so pot chips huddle into a cohesive mound
                                uint32_t both_pot = (tag_a == GROUP_POT_TAG && tag_b == GROUP_POT_TAG) ? 1u : 0u;
                                float rest = both_pot ? 0.08f : p_bounce;
                                float j = -(1.0f + rest) * vn;
                                float free_imp = both_pot ? 0.36f : 0.46f;
                                float imp_a = a_is_pusher ? 0.05f : (b_is_pusher ? 0.92f : free_imp);
                                float imp_b = b_is_pusher ? 0.05f : (a_is_pusher ? 0.92f : free_imp);

                                chip_state[ia + 3] -= nx_c * j * imp_a;
                                chip_state[ia + 5] -= nz_c * j * imp_a;
                                chip_state[ib + 3] += nx_c * j * imp_b;
                                chip_state[ib + 5] += nz_c * j * imp_b;

                                float vt = -rvx * nz_c + rvz * nx_c;
                                if (!a_is_pusher) chip_state[ia + 10] += vt * 0.65f;
                                if (!b_is_pusher) chip_state[ib + 10] -= vt * 0.65f;

                                float impact = -vn;
                                if (impact > 0.65f) {
                                    chip_sleeping[a] = 0;
                                    chip_sleeping[b] = 0;
                                }
                                if (impact > min_lateral_speed) {
                                    float mid_x = (chip_state[ia + 0] + chip_state[ib + 0]) * 0.5f;
                                    float layer = chip_state[ia + 1] / p_chip_height;
                                    emit_audio_event(AUDIO_EVT_CHIP_CHIP, impact, mid_x, layer);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Commit persistent support state + decisive sleep check (0% idle GPU & 0 phantom audio!)
    for (uint32_t c = 0; c < chip_count; c++) {
        chip_was_supported[c] = chip_supported_now[c];
        if (chip_sleeping[c]) continue;

        uint32_t i = c * STRIDE;
        if (staging_active && chip_state[i + 13] == GROUP_STAGING_TAG) {
            // Keep awake only while moving toward finger target or dropping into stack
            float goal_x = staging_target_x + staging_off_x[c];
            float goal_y = staging_off_y[c];
            float goal_z = staging_target_z + staging_off_z[c];
            float err_sq =
                (goal_x - chip_state[i + 0]) * (goal_x - chip_state[i + 0]) +
                (goal_y - chip_state[i + 1]) * (goal_y - chip_state[i + 1]) +
                (goal_z - chip_state[i + 2]) * (goal_z - chip_state[i + 2]);
            if (err_sq > 0.0001f || chip_state[i + 4] < -0.02f) {
                active = 1;
            }
            continue;
        }

        // Prevent a pot chip from sleeping while still stranded outside the betting-line corral
        if (pot_basin_enabled && chip_state[i + 13] == GROUP_POT_TAG) {
            float max_z_allow = pot_basin_cz + pot_basin_rz + 0.08f;
            float max_x_allow = pot_basin_rx + 0.22f;
            if (chip_state[i + 2] > max_z_allow ||
                chip_state[i + 0] > max_x_allow ||
                chip_state[i + 0] < -max_x_allow) {
                active = 1;
                continue;
            }
        }

        float speed_sq =
            chip_state[i + 3] * chip_state[i + 3] +
            chip_state[i + 4] * chip_state[i + 4] +
            chip_state[i + 5] * chip_state[i + 5];
        float tilt_sq =
            chip_state[i + 6] * chip_state[i + 6] +
            chip_state[i + 8] * chip_state[i + 8];
        float omega_sq =
            chip_state[i + 9] * chip_state[i + 9] +
            chip_state[i + 10] * chip_state[i + 10] +
            chip_state[i + 11] * chip_state[i + 11];

        if (chip_supported_now[c] != 0 && speed_sq < 0.0025f && tilt_sq < 0.0025f && omega_sq < 0.015f) {
            chip_state[i + 3] = 0.0f;
            chip_state[i + 4] = 0.0f;
            chip_state[i + 5] = 0.0f;
            chip_state[i + 6] = 0.0f;
            chip_state[i + 8] = 0.0f;
            chip_state[i + 9] = 0.0f;
            chip_state[i + 10] = 0.0f;
            chip_state[i + 11] = 0.0f;
            chip_sleeping[c] = 1;
        } else {
            active = 1;
        }
    }

    return active;
}

__attribute__((export_name("consume_impact_energy")))
float consume_impact_energy(void) {
    float e = last_impact_energy;
    last_impact_energy = 0.0f;
    return e;
}
