#include <stdint.h>

#define MAX_CHIPS 256
#define STRIDE 10

// Per-chip state (10 floats = 40 bytes):
// [0:x, 1:y, 2:z, 3:vx, 4:vy, 5:vz, 6:rotX, 7:rotZ, 8:denomIdx, 9:groupTag]
// groupTag: 0=pot, 1=staging, 2=seat/other, 3=sweeping
static float chip_state[MAX_CHIPS * STRIDE];
static uint32_t chip_count = 0;
static float last_impact_energy = 0.0f;
static uint32_t rng_state = 0x9E3779B9u;

// Externalized tunable physics parameters (matching DESIGN.md)
static float p_gravity = -14.5f;
static float p_felt_friction = 0.87f;
static float p_bounce = 0.22f;
static float p_chip_radius = 0.20f;
static float p_chip_height = 0.042f;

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
    chip_state[i + 7] = 0.0f;
    chip_state[i + 8] = denom_idx;
    chip_state[i + 9] = group_tag;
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
    chip_state[i + 6] = (fast_rand() - 0.5f) * 0.35f;
    chip_state[i + 7] = (fast_rand() - 0.5f) * 0.35f;
    return idx;
}

/**
 * Slides all chips in a given group toward (tx, tz) with clay-chip inertia.
 * If avalanche != 0, adds dramatic all-in spread and lift!
 */
__attribute__((export_name("glide_group_to")))
void glide_group_to(float from_tag, float to_tag, float tx, float tz, float power, uint32_t avalanche) {
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        if (chip_state[i + 9] == from_tag) {
            float dx = tx - chip_state[i + 0];
            float dz = tz - chip_state[i + 2];
            float spread_x = (fast_rand() - 0.5f) * (avalanche ? 1.8f : 0.45f);
            float spread_z = (fast_rand() - 0.5f) * (avalanche ? 1.4f : 0.35f);
            chip_state[i + 3] = (dx + spread_x) * power;
            chip_state[i + 4] = avalanche ? (1.2f + fast_rand() * 2.2f) : (0.35f + fast_rand() * 0.4f);
            chip_state[i + 5] = (dz + spread_z) * power;
            chip_state[i + 6] = (fast_rand() - 0.5f) * (avalanche ? 0.9f : 0.25f);
            chip_state[i + 7] = (fast_rand() - 0.5f) * (avalanche ? 0.9f : 0.25f);
            chip_state[i + 9] = to_tag;
        }
    }
}

__attribute__((export_name("clear_group")))
void clear_group(float tag) {
    uint32_t write_idx = 0;
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t ri = c * STRIDE;
        if (chip_state[ri + 9] != tag) {
            if (write_idx != c) {
                uint32_t wi = write_idx * STRIDE;
                for (uint32_t k = 0; k < STRIDE; k++) {
                    chip_state[wi + k] = chip_state[ri + k];
                }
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
    const float min_dist = p_chip_radius * 1.92f;
    const float min_dist_sq = min_dist * min_dist;
    uint32_t active = 0;
    last_impact_energy = 0.0f;

    // 1. Integrate motion + felt collision + table rail boundary
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        float x = chip_state[i + 0];
        float y = chip_state[i + 1];
        float z = chip_state[i + 2];
        float vx = chip_state[i + 3];
        float vy = chip_state[i + 4];
        float vz = chip_state[i + 5];
        float rx = chip_state[i + 6];
        float rz = chip_state[i + 7];

        vy += p_gravity * dt;
        x += vx * dt;
        y += vy * dt;
        z += vz * dt;

        // Felt surface collision
        if (y < half_h) {
            if (vy < -0.35f) {
                float impact = -vy;
                if (impact > last_impact_energy) last_impact_energy = impact;
                vy = -vy * p_bounce;
            } else {
                vy = 0.0f;
            }
            y = half_h;
            vx *= p_felt_friction;
            vz *= p_felt_friction;
            rx *= 0.72f;
            rz *= 0.72f;
        }

        // Elliptical table rail soft bounce (x/2.2)^2 + (z/3.0)^2 <= 1
        float nx = x / 2.15f;
        float nz = z / 2.95f;
        float r2 = nx * nx + nz * nz;
        if (r2 > 1.0f) {
            float inv = 1.0f / fast_sqrt(r2);
            x *= inv;
            z *= inv;
            vx *= -0.35f;
            vz *= -0.35f;
        }

        chip_state[i + 0] = x;
        chip_state[i + 1] = y;
        chip_state[i + 2] = z;
        chip_state[i + 3] = vx;
        chip_state[i + 4] = vy;
        chip_state[i + 5] = vz;
        chip_state[i + 6] = rx;
        chip_state[i + 7] = rz;
    }

    // 2. Pairwise cylinder stacking & lateral bump resolution
    for (uint32_t a = 0; a < chip_count; a++) {
        uint32_t ia = a * STRIDE;
        for (uint32_t b = a + 1; b < chip_count; b++) {
            uint32_t ib = b * STRIDE;
            float dx = chip_state[ib + 0] - chip_state[ia + 0];
            float dz = chip_state[ib + 2] - chip_state[ia + 2];
            float dist_sq = dx * dx + dz * dz;

            if (dist_sq < min_dist_sq) {
                float dy = chip_state[ib + 1] - chip_state[ia + 1];
                float abs_dy = dy < 0.0f ? -dy : dy;

                // Vertical stacking if roughly aligned
                if (dist_sq < (p_chip_radius * p_chip_radius * 0.9f) && abs_dy < p_chip_height) {
                    if (chip_state[ib + 1] >= chip_state[ia + 1]) {
                        chip_state[ib + 1] = chip_state[ia + 1] + p_chip_height;
                        if (chip_state[ib + 4] < -0.3f) {
                            float imp = -chip_state[ib + 4];
                            if (imp > last_impact_energy) last_impact_energy = imp;
                        }
                        if (chip_state[ib + 4] < 0.0f) chip_state[ib + 4] = 0.0f;
                        chip_state[ib + 3] *= 0.82f;
                        chip_state[ib + 5] *= 0.82f;
                    } else {
                        chip_state[ia + 1] = chip_state[ib + 1] + p_chip_height;
                        if (chip_state[ia + 4] < 0.0f) chip_state[ia + 4] = 0.0f;
                    }
                } else if (abs_dy < p_chip_height * 0.85f) {
                    // Lateral collision bump
                    float dist = fast_sqrt(dist_sq + 0.0001f);
                    float overlap = (min_dist - dist) * 0.42f;
                    float px = (dx / dist) * overlap;
                    float pz = (dz / dist) * overlap;
                    chip_state[ia + 0] -= px;
                    chip_state[ia + 2] -= pz;
                    chip_state[ib + 0] += px;
                    chip_state[ib + 2] += pz;
                }
            }
        }
    }

    // 3. Sleep check (returns 0 when all chips are settled -> stops WebGL loop!)
    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * STRIDE;
        float speed_sq =
            chip_state[i + 3] * chip_state[i + 3] +
            chip_state[i + 4] * chip_state[i + 4] +
            chip_state[i + 5] * chip_state[i + 5];
        float rot_sq =
            chip_state[i + 6] * chip_state[i + 6] +
            chip_state[i + 7] * chip_state[i + 7];

        if (speed_sq < 0.0004f && rot_sq < 0.0004f) {
            chip_state[i + 3] = 0.0f;
            chip_state[i + 4] = 0.0f;
            chip_state[i + 5] = 0.0f;
            chip_state[i + 6] = 0.0f;
            chip_state[i + 7] = 0.0f;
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
