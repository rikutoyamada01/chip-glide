#include <stdint.h>

#define MAX_CHIPS 256
#define STRIDE 14

// Per-chip state (14 floats = 56 bytes):
// [0:x, 1:y, 2:z, 3:vx, 4:vy, 5:vz,
//  6:rotX, 7:rotY, 8:rotZ,
//  9:omegaX, 10:omegaY, 11:omegaZ,
//  12:denomIdx, 13:groupTag]
// groupTag: 0=pot, 1=staging, 2=rack, 3=sweeping
static float chip_state[MAX_CHIPS * STRIDE];
static uint8_t chip_sleeping[MAX_CHIPS];
static uint32_t chip_count = 0;
static float last_impact_energy = 0.0f;
static uint32_t rng_state = 0x9E3779B9u;

// Externalized tunable physics parameters (driven per ChipSkin material profile)
static float p_gravity = -16.2f;
static float p_felt_friction = 0.88f;
static float p_bounce = 0.20f;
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

static void wake_all_chips(void) {
    for (uint32_t c = 0; c < chip_count; c++) {
        chip_sleeping[c] = 0;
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

__attribute__((export_name("set_params")))
void set_params(float gravity, float friction, float bounce) {
    p_gravity = gravity;
    p_felt_friction = friction;
    p_bounce = bounce;
}

__attribute__((export_name("reset_chips")))
void reset_chips(void) {
    chip_count = 0;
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
    // Deterministic hand-stacked resting yaw (+/-13deg around upright) so live raise
    // preview re-spawns never spin chips and denomination numerals stay readable.
    int32_t layer_id = (int32_t)(y * 23.0f + 0.5f);
    uint32_t h = ((uint32_t)layer_id * 73856093u) ^
                 ((uint32_t)(int32_t)denom_idx * 19349663u) ^
                 ((uint32_t)(int32_t)group_tag * 83492791u);
    h ^= h >> 13;
    h *= 0x5bd1e995u;
    h ^= h >> 15;
    chip_state[i + 7] = ((float)(h & 0x3FFu) / 1023.0f - 0.5f) * 0.44f;
    chip_state[i + 8] = 0.0f;
    chip_state[i + 9] = 0.0f;
    chip_state[i + 10] = 0.0f;
    chip_state[i + 11] = 0.0f;
    chip_state[i + 12] = denom_idx;
    chip_state[i + 13] = group_tag;
    // Spawned static stack chips start asleep so resting towers never jitter or buzz!
    chip_sleeping[chip_count] = 1;
    chip_count++;
    return (int32_t)(chip_count - 1);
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
    chip_state[i + 9] = (fast_rand() - 0.5f) * 3.2f;
    chip_state[i + 10] = (fast_rand() - 0.5f) * 4.5f;
    chip_state[i + 11] = (fast_rand() - 0.5f) * 3.2f;
    chip_sleeping[idx] = 0;
    return idx;
}

/**
 * Slides all chips in a given group toward (tx, tz) with clay-chip inertia,
 * controlled yaw spin, and optional dramatic all-in avalanche.
 */
__attribute__((export_name("glide_group_to")))
void glide_group_to(float from_tag, float to_tag, float tx, float tz, float power, uint32_t avalanche) {
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        if (chip_state[i + 13] == from_tag) {
            float dx = tx - chip_state[i + 0];
            float dz = tz - chip_state[i + 2];
            float height_factor = clampf(chip_state[i + 1] * 2.4f, 0.0f, 1.0f);
            float spread_x = (fast_rand() - 0.5f) * (avalanche ? 1.85f : 0.36f);
            float spread_z = (fast_rand() - 0.5f) * (avalanche ? 1.45f : 0.30f);

            float top_boost = 1.0f + height_factor * (avalanche ? 0.32f : 0.12f);
            chip_state[i + 3] = (dx + spread_x) * power * top_boost;
            chip_state[i + 4] = avalanche
                ? (1.1f + fast_rand() * 2.0f + height_factor * 0.55f)
                : (0.20f + fast_rand() * 0.28f + height_factor * 0.12f);
            chip_state[i + 5] = (dz + spread_z) * power * top_boost;

            chip_state[i + 6] = (fast_rand() - 0.5f) * (avalanche ? 0.65f : 0.12f);
            chip_state[i + 8] = (fast_rand() - 0.5f) * (avalanche ? 0.65f : 0.12f);
            chip_state[i + 9] = (fast_rand() - 0.5f) * (avalanche ? 5.2f : 1.5f);
            chip_state[i + 10] = (fast_rand() - 0.5f) * (avalanche ? 5.8f : 1.6f);
            chip_state[i + 11] = (fast_rand() - 0.5f) * (avalanche ? 5.2f : 1.5f);
            chip_state[i + 13] = to_tag;
            chip_sleeping[c] = 0;
        }
    }
}

/**
 * Tactile casino "chip riffle / shuffle" hop on the player's own rack (groupTag == 2).
 */
__attribute__((export_name("shuffle_group")))
void shuffle_group(float group_tag) {
    uint32_t seq = 0;
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        if (chip_state[i + 13] == group_tag) {
            float wave = (float)(seq % 5) * 0.22f;
            float side = (seq & 1u) ? 1.0f : -1.0f;
            chip_state[i + 4] = 1.65f + wave + fast_rand() * 0.45f;
            chip_state[i + 3] += side * (0.08f + fast_rand() * 0.08f);
            chip_state[i + 5] += (fast_rand() - 0.5f) * 0.12f;
            chip_state[i + 9] = side * (2.2f + fast_rand() * 1.6f);
            chip_state[i + 10] = (fast_rand() - 0.5f) * 3.8f;
            chip_state[i + 11] = -side * (2.0f + fast_rand() * 1.5f);
            chip_sleeping[c] = 0;
            seq++;
        }
    }
}

__attribute__((export_name("clear_group")))
void clear_group(float tag) {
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
            }
            write_idx++;
        }
    }
    chip_count = write_idx;
}

__attribute__((export_name("step_physics")))
uint32_t step_physics(float dt) {
    if (dt > 0.05f) dt = 0.05f;
    const float half_h = p_chip_height * 0.5f;
    const float min_dist = p_chip_radius * 1.96f;
    const float min_dist_sq = min_dist * min_dist;
    // Impact threshold strictly above 1-frame resting gravity (-p_gravity * dt <= 0.96)
    // so resting stacked chips can NEVER fire phantom click loops!
    const float min_audible_impact = 1.25f;
    uint32_t active = 0;
    last_impact_energy = 0.0f;

    // 1. Integrate only awake chips (skip gravity on sleeping settled stacks!)
    for (uint32_t c = 0; c < chip_count; c++) {
        if (chip_sleeping[c]) continue;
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

        // Felt surface collision with damped edge-catch wobble
        float tilt_lift = (rx < 0.0f ? -rx : rx) + (rz < 0.0f ? -rz : rz);
        float floor_y = half_h + clampf(tilt_lift * p_chip_radius * 0.30f, 0.0f, 0.05f);

        if (y <= floor_y) {
            if (vy < -min_audible_impact) {
                float impact = -vy;
                if (impact > last_impact_energy) last_impact_energy = impact;
                vy = -vy * p_bounce;
                wx = -rx * 7.5f + (fast_rand() - 0.5f) * impact * 0.55f;
                wz = -rz * 7.5f + (fast_rand() - 0.5f) * impact * 0.55f;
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
        }

        // Elliptical inner table rail soft cushion bounce
        float nx = x / 2.12f;
        float nz = z / 2.92f;
        float r2 = nx * nx + nz * nz;
        if (r2 > 1.0f) {
            float inv = 1.0f / fast_sqrt(r2);
            x *= inv;
            z *= inv;
            vx *= -0.38f;
            vz *= -0.38f;
            wy += (vx - vz) * 0.9f;
            float rail_hit = fast_sqrt(vx * vx + vz * vz);
            if (rail_hit > 1.1f && rail_hit > last_impact_energy) {
                last_impact_energy = rail_hit * 0.65f;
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

    // 2. Pairwise cylinder stacking & lateral impulse (2 passes so tall towers settle cleanly)
    for (int pass = 0; pass < 2; pass++) {
        for (uint32_t a = 0; a < chip_count; a++) {
            uint32_t ia = a * STRIDE;
            for (uint32_t b = a + 1; b < chip_count; b++) {
                if (chip_sleeping[a] && chip_sleeping[b]) continue;
                uint32_t ib = b * STRIDE;
                float dx = chip_state[ib + 0] - chip_state[ia + 0];
                float dz = chip_state[ib + 2] - chip_state[ia + 2];
                float dist_sq = dx * dx + dz * dz;

                if (dist_sq < min_dist_sq) {
                    float dy = chip_state[ib + 1] - chip_state[ia + 1];
                    float abs_dy = dy < 0.0f ? -dy : dy;

                    // Vertical stacking if roughly aligned
                    if (dist_sq < (p_chip_radius * p_chip_radius * 0.92f) && abs_dy < p_chip_height) {
                        uint32_t upper = (chip_state[ib + 1] >= chip_state[ia + 1]) ? b : a;
                        uint32_t lower = (upper == b) ? a : b;
                        uint32_t iu = upper * STRIDE;
                        uint32_t il = lower * STRIDE;

                        chip_state[iu + 1] = chip_state[il + 1] + p_chip_height;
                        if (pass == 0 && chip_state[iu + 4] < -min_audible_impact) {
                            float imp = -chip_state[iu + 4];
                            if (imp > last_impact_energy) last_impact_energy = imp;
                        }
                        if (chip_state[iu + 4] < 0.0f) chip_state[iu + 4] = 0.0f;

                        // Clay-on-clay friction settles stacked chips decisively
                        chip_state[iu + 3] *= 0.76f;
                        chip_state[iu + 5] *= 0.76f;
                        chip_state[iu + 6] *= 0.68f;
                        chip_state[iu + 8] *= 0.68f;
                        chip_state[iu + 9] *= 0.62f;
                        chip_state[iu + 10] *= 0.70f;
                        chip_state[iu + 11] *= 0.62f;
                    } else if (pass == 0 && abs_dy < p_chip_height * 0.88f) {
                        // Lateral rigid-body collision bump + momentum transfer
                        float dist = fast_sqrt(dist_sq + 0.0001f);
                        float nx_c = dx / dist;
                        float nz_c = dz / dist;
                        float overlap = (min_dist - dist) * 0.44f;

                        chip_state[ia + 0] -= nx_c * overlap;
                        chip_state[ia + 2] -= nz_c * overlap;
                        chip_state[ib + 0] += nx_c * overlap;
                        chip_state[ib + 2] += nz_c * overlap;

                        float rvx = chip_state[ib + 3] - chip_state[ia + 3];
                        float rvz = chip_state[ib + 5] - chip_state[ia + 5];
                        float vn = rvx * nx_c + rvz * nz_c;
                        if (vn < 0.0f) {
                            float j = -(1.0f + p_bounce) * vn * 0.45f;
                            chip_state[ia + 3] -= nx_c * j;
                            chip_state[ia + 5] -= nz_c * j;
                            chip_state[ib + 3] += nx_c * j;
                            chip_state[ib + 5] += nz_c * j;

                            float vt = -rvx * nz_c + rvz * nx_c;
                            chip_state[ia + 10] += vt * 0.8f;
                            chip_state[ib + 10] -= vt * 0.8f;

                            float impact = -vn;
                            if (impact > 0.75f) {
                                chip_sleeping[a] = 0;
                                chip_sleeping[b] = 0;
                            }
                            if (impact > 1.15f && impact > last_impact_energy) {
                                last_impact_energy = impact;
                            }
                        }
                    }
                }
            }
        }
    }

    // 3. Decisive sleep check (returns 0 when every chip is settled -> stops WebGL loop & sound!)
    for (uint32_t c = 0; c < chip_count; c++) {
        if (chip_sleeping[c]) continue;
        uint32_t i = c * STRIDE;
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

        if (speed_sq < 0.0025f && tilt_sq < 0.0025f && omega_sq < 0.015f) {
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

    (void)wake_all_chips;
    return active;
}

__attribute__((export_name("consume_impact_energy")))
float consume_impact_energy(void) {
    float e = last_impact_energy;
    last_impact_energy = 0.0f;
    return e;
}
