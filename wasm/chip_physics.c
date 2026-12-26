#include <stdint.h>

#define MAX_CHIPS 256

// 1チップあたりの状態: [x, y, z, vx, vy, vz, rotX, rotZ] (8 floats = 32 bytes)
static float chip_state[MAX_CHIPS * 8];
static uint32_t chip_count = 0;

// 衝突強度イベント（JS側でWeb AudioのSE再生に使用）
static float last_impact_energy = 0.0f;

__attribute__((export_name("get_state_ptr")))
float* get_state_ptr(void) {
    return chip_state;
}

__attribute__((export_name("get_chip_count")))
uint32_t get_chip_count(void) {
    return chip_count;
}

__attribute__((export_name("reset_chips")))
void reset_chips(void) {
    chip_count = 0;
    last_impact_energy = 0.0f;
}

__attribute__((export_name("spawn_chip")))
int32_t spawn_chip(float x, float y, float z) {
    if (chip_count >= MAX_CHIPS) return -1;
    uint32_t i = chip_count * 8;
    chip_state[i + 0] = x;
    chip_state[i + 1] = y;
    chip_state[i + 2] = z;
    chip_state[i + 3] = 0.0f;
    chip_state[i + 4] = 0.0f;
    chip_state[i + 5] = 0.0f;
    chip_state[i + 6] = 0.0f;
    chip_state[i + 7] = 0.0f;
    chip_count++;
    return (int32_t)(chip_count - 1);
}

__attribute__((export_name("apply_impulse")))
void apply_impulse(uint32_t idx, float ix, float iy, float iz) {
    if (idx >= chip_count) return;
    uint32_t i = idx * 8;
    chip_state[i + 3] += ix;
    chip_state[i + 4] += iy;
    chip_state[i + 5] += iz;
}

__attribute__((export_name("step_physics")))
uint32_t step_physics(float dt) {
    const float gravity = -9.8f;
    const float felt_friction = 0.88f;
    const float chip_half_h = 0.018f;
    uint32_t active = 0;
    last_impact_energy = 0.0f;

    for (uint32_t c = 0; c < chip_count; c++) {
        uint32_t i = c * 8;
        float x = chip_state[i + 0];
        float y = chip_state[i + 1];
        float z = chip_state[i + 2];
        float vx = chip_state[i + 3];
        float vy = chip_state[i + 4];
        float vz = chip_state[i + 5];

        vy += gravity * dt;
        x += vx * dt;
        y += vy * dt;
        z += vz * dt;

        // テーブル面との衝突
        if (y < chip_half_h) {
            if (vy < -0.25f) {
                float impact = -vy;
                if (impact > last_impact_energy) last_impact_energy = impact;
                vy = -vy * 0.22f;
            } else {
                vy = 0.0f;
            }
            y = chip_half_h;
            vx *= felt_friction;
            vz *= felt_friction;
        }

        float speed_sq = vx * vx + vy * vy + vz * vz;
        if (speed_sq < 0.0001f && y <= chip_half_h + 0.0001f) {
            vx = 0.0f;
            vy = 0.0f;
            vz = 0.0f;
        } else {
            active = 1;
        }

        chip_state[i + 0] = x;
        chip_state[i + 1] = y;
        chip_state[i + 2] = z;
        chip_state[i + 3] = vx;
        chip_state[i + 4] = vy;
        chip_state[i + 5] = vz;
    }

    // 1なら次フレームも描画継続、0ならオンデマンド描画スリープ可能
    return active;
}

__attribute__((export_name("consume_impact_energy")))
float consume_impact_energy(void) {
    float e = last_impact_energy;
    last_impact_energy = 0.0f;
    return e;
}
