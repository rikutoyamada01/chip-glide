import { describe, expect, it } from 'vitest';
import { CHIP_SKINS } from '../render/chipSkins';
import {
  AUDIO_EVENT_STRIDE,
  AUDIO_EVT_CHIP_CHIP,
  AUDIO_EVT_CHIP_FELT,
  AUDIO_EVT_CHIP_RAIL,
  type WasmPhysicsExports,
} from '../render/wasmPhysics';
import { SoundEngine } from './soundEngine';

async function loadCompiledWasm(): Promise<WasmPhysicsExports> {
  const fsModuleName = 'node:fs/promises';
  const fs = (await import(/* @vite-ignore */ fsModuleName)) as {
    readFile: (path: URL) => Promise<Uint8Array>;
  };
  const bytes = await fs.readFile(new URL('../../public/wasm/chip_physics.wasm', import.meta.url));
  const instantiated = await WebAssembly.instantiate(new Uint8Array(bytes), {});
  return instantiated.instance.exports as unknown as WasmPhysicsExports;
}

function readAudioKinds(wasm: WasmPhysicsExports): number[] {
  const count = wasm.get_audio_event_count();
  if (count === 0) return [];
  const buf = new Float32Array(
    wasm.memory.buffer,
    wasm.get_audio_events_ptr(),
    count * AUDIO_EVENT_STRIDE
  );
  const kinds: number[] = [];
  for (let i = 0; i < count; i++) {
    kinds.push(Math.round(buf[i * AUDIO_EVENT_STRIDE]));
  }
  return kinds;
}

describe('Unified C/WASM Physics & Acoustics Simulator', () => {
  it('emits zero active frames, zero audio events, and zero felt slide on resting tall stacks', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    // Heaviest skin gravity (Obsidian & Brass = -19.2)
    wasm.set_params(-19.2, 0.87, 0.15);

    for (let layer = 0; layer < 10; layer++) {
      wasm.spawn_chip(-0.44, 0.022 + layer * 0.044, 2.0, 1, 2);
      wasm.spawn_chip(0.44, 0.022 + layer * 0.044, 2.0, 2, 2);
    }

    for (let frame = 0; frame < 60; frame++) {
      const active = wasm.step_physics(1 / 30);
      expect(active).toBe(0);
      expect(wasm.get_audio_event_count()).toBe(0);
      expect(wasm.get_felt_slide_energy()).toBe(0);
    }
  });

  it('physically pushes pot chips during live raise drag with zero penetration and native audio', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    wasm.set_params(-16.8, 0.86, 0.17);
    const stride = wasm.get_stride();
    const minDist = 0.205 * 1.98;

    // 1. Spawn a 4-chip pot tower directly in the raise path at (0, y, 0.28)
    for (let layer = 0; layer < 4; layer++) {
      wasm.spawn_chip(0.0, 0.022 + layer * 0.044, 0.28, 2, 0);
    }

    // 2. Start live raise preview at z = 1.24 with a 4-chip staging stack
    wasm.set_staging_target(0.0, 1.24, 1);
    for (let layer = 0; layer < 4; layer++) {
      wasm.spawn_staging_chip(0.0, 0.022 + layer * 0.044, 0.0, 3, 0);
    }

    let chipClackEvents = 0;
    let peakSlideEnergy = 0;
    let worstOverlapRatio = 1.0;

    // 3. Push the finger target smoothly forward into the pot stack across 65 frames
    for (let frame = 0; frame < 65; frame++) {
      const t = Math.min(1, frame / 35);
      const targetZ = 1.24 - t * 0.96; // moves straight to z = 0.28!
      wasm.set_staging_target(0.0, targetZ, 1);
      wasm.step_physics(1 / 60);

      const kinds = readAudioKinds(wasm);
      chipClackEvents += kinds.filter((k) => k === AUDIO_EVT_CHIP_CHIP).length;
      peakSlideEnergy = Math.max(peakSlideEnergy, wasm.get_felt_slide_energy());

      // Assert zero penetration between any same-height staging chip and pot chip
      const count = wasm.get_chip_count();
      const view = new Float32Array(wasm.memory.buffer, wasm.get_state_ptr(), count * stride);
      for (let a = 0; a < count; a++) {
        const tagA = view[a * stride + 13];
        if (tagA !== 1) continue;
        for (let b = 0; b < count; b++) {
          const tagB = view[b * stride + 13];
          if (tagB !== 0) continue;
          const dy = Math.abs(view[a * stride + 1] - view[b * stride + 1]);
          if (dy < 0.04) {
            const dx = view[a * stride + 0] - view[b * stride + 0];
            const dz = view[a * stride + 2] - view[b * stride + 2];
            const ratio = Math.hypot(dx, dz) / minDist;
            if (ratio < worstOverlapRatio) worstOverlapRatio = ratio;
          }
        }
      }
      wasm.clear_audio_events();
    }

    // Verify pot chips were genuinely shoved out of the way (original z was 0.28)
    const count = wasm.get_chip_count();
    const finalView = new Float32Array(wasm.memory.buffer, wasm.get_state_ptr(), count * stride);
    let maxPotDisplacement = 0;
    for (let i = 0; i < count; i++) {
      if (finalView[i * stride + 13] === 0) {
        const disp = Math.hypot(finalView[i * stride + 0], finalView[i * stride + 2] - 0.28);
        if (disp > maxPotDisplacement) maxPotDisplacement = disp;
      }
    }

    expect(worstOverlapRatio).toBeGreaterThanOrEqual(0.88);
    expect(maxPotDisplacement).toBeGreaterThan(0.28);
    expect(chipClackEvents).toBeGreaterThan(0);
    expect(peakSlideEnergy).toBeGreaterThan(0.3);

    // Let everything settle at the held finger target -> felt slide energy must drop back to 0!
    for (let f = 0; f < 90; f++) {
      wasm.step_physics(1 / 60);
    }
    expect(wasm.get_felt_slide_energy()).toBe(0);
  });

  it('distinguishes CHIP_FELT landings, CHIP_CHIP stack clacks, and CHIP_RAIL cushion bumps', async () => {
    const wasm = await loadCompiledWasm();
    wasm.set_params(-16.8, 0.86, 0.17);

    // A) Drop a single chip onto empty felt -> must emit AUDIO_EVT_CHIP_FELT
    wasm.reset_chips();
    wasm.launch_chip(0.0, 0.35, 0.0, 0.0, -0.5, 0.0, 1, 0);
    let sawFelt = false;
    for (let f = 0; f < 40; f++) {
      wasm.step_physics(1 / 60);
      if (readAudioKinds(wasm).includes(AUDIO_EVT_CHIP_FELT)) sawFelt = true;
    }
    expect(sawFelt).toBe(true);

    // B) Drop a chip onto an existing resting chip -> must emit AUDIO_EVT_CHIP_CHIP
    wasm.reset_chips();
    wasm.spawn_chip(0.0, 0.022, 0.0, 1, 0);
    wasm.launch_chip(0.0, 0.32, 0.0, 0.0, -0.8, 0.0, 2, 0);
    let sawChipChip = false;
    for (let f = 0; f < 40; f++) {
      wasm.step_physics(1 / 60);
      if (readAudioKinds(wasm).includes(AUDIO_EVT_CHIP_CHIP)) sawChipChip = true;
    }
    expect(sawChipChip).toBe(true);

    // C) Launch a chip fast toward the elliptical table rail (e.g. during pot sweep) -> AUDIO_EVT_CHIP_RAIL
    wasm.reset_chips();
    wasm.set_pot_basin(0.0, -0.18, 0.78, 0.44, 0);
    wasm.launch_chip(1.85, 0.022, 0.0, 4.5, 0.0, 0.0, 3, 0);
    let sawRail = false;
    for (let f = 0; f < 30; f++) {
      wasm.step_physics(1 / 60);
      if (readAudioKinds(wasm).includes(AUDIO_EVT_CHIP_RAIL)) sawRail = true;
    }
    expect(sawRail).toBe(true);
  });

  it('clusters a 48-chip 4-way all-in pot cohesively behind the center bet line and within portrait width', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    wasm.set_params(-16.8, 0.86, 0.17);
    wasm.set_pot_basin(0.0, -0.18, 0.72, 0.44, 1);
    const stride = wasm.get_stride();

    // 1. Local player all-in (18 chips gliding from player rack toward pot center z = -0.18)
    for (let i = 0; i < 18; i++) {
      const col = Math.floor(i / 6);
      const row = i % 6;
      wasm.spawn_chip((col - 1) * 0.44, 0.022 + row * 0.044, 1.95, i % 6, 2);
    }
    wasm.glide_group_to(2, 0, 0.0, -0.18, 3.2, 1);

    // 2. Three opponents tossing 10 chips each from left, top, and right seats
    const oppSeats = [
      { x: -1.4, z: -0.35 },
      { x: 0.0, z: -1.45 },
      { x: 1.4, z: -0.35 },
    ];
    for (const seat of oppSeats) {
      for (let i = 0; i < 10; i++) {
        const dx = 0.0 - seat.x;
        const dz = -0.18 - seat.z;
        wasm.launch_chip(seat.x, 0.18 + i * 0.03, seat.z, dx * 1.85, 1.35, dz * 1.85, i % 5, 0);
      }
    }

    // Must erupt explosively in 3D mid-air AND settle cleanly to sleep (no infinite oscillation!)
    let settledFrame = -1;
    let peakY = 0;
    let peakMidAirTilt = 0;
    for (let frame = 0; frame < 480; frame++) {
      const active = wasm.step_physics(1 / 60);
      if (frame < 50) {
        const curCount = wasm.get_chip_count();
        const v = new Float32Array(wasm.memory.buffer, wasm.get_state_ptr(), curCount * stride);
        for (let i = 0; i < curCount; i++) {
          peakY = Math.max(peakY, v[i * stride + 1]);
          peakMidAirTilt = Math.max(
            peakMidAirTilt,
            Math.abs(v[i * stride + 6]),
            Math.abs(v[i * stride + 8])
          );
        }
      }
      if (active === 0) {
        settledFrame = frame;
        break;
      }
    }
    expect(settledFrame).toBeGreaterThan(0);
    expect(settledFrame).toBeLessThan(480);
    // Explosive ALL-IN height & 3D mid-air tumble/flip verified!
    expect(peakY).toBeGreaterThan(0.45);
    expect(peakMidAirTilt).toBeGreaterThan(0.65);

    const count = wasm.get_chip_count();
    expect(count).toBe(48);
    const view = new Float32Array(wasm.memory.buffer, wasm.get_state_ptr(), count * stride);

    let maxAbsX = 0;
    let maxZ = -Infinity;
    let sumZ = 0;
    let diagonallyLeaningChips = 0;
    for (let i = 0; i < count; i++) {
      const x = view[i * stride + 0];
      const z = view[i * stride + 2];
      const tiltMag = Math.hypot(view[i * stride + 6], view[i * stride + 8]);
      if (tiltMag >= 0.12) diagonallyLeaningChips++;
      maxAbsX = Math.max(maxAbsX, Math.abs(x));
      maxZ = Math.max(maxZ, z);
      sumZ += z;
    }
    const meanZ = sumZ / count;

    // All 48 chips must stay inside the portrait viewport (|x| <= 1.05) and behind the center bet line (z = +0.52)
    expect(maxAbsX).toBeLessThanOrEqual(1.05);
    expect(maxZ).toBeLessThanOrEqual(0.38);
    expect(meanZ).toBeGreaterThan(-0.55);
    expect(meanZ).toBeLessThan(0.15);
    // Settled casino pile must contain visibly leaning diagonal chips resting on rims!
    expect(diagonallyLeaningChips).toBeGreaterThanOrEqual(3);

    // Zero phantom audio once settled
    for (let f = 0; f < 20; f++) {
      expect(wasm.step_physics(1 / 60)).toBe(0);
      expect(wasm.get_audio_event_count()).toBe(0);
      expect(wasm.get_felt_slide_energy()).toBe(0);
    }
  });

  it('allows overhanging pot chips to settle and sleep diagonally on lower chip rims without clipping felt', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    wasm.set_params(-16.8, 0.86, 0.17);
    const stride = wasm.get_stride();

    // Build a 3-chip resting pot stack at (0, y, -0.2)
    for (let layer = 0; layer < 3; layer++) {
      wasm.spawn_chip(0.0, 0.022 + layer * 0.044, -0.2, 1, 0);
    }
    // Drop a pot chip overhanging the +X rim of that 3-chip stack
    const leaningIdx = wasm.launch_chip(0.21, 0.24, -0.2, 0.0, -0.4, 0.0, 3, 0);

    let settled = false;
    for (let frame = 0; frame < 180; frame++) {
      if (wasm.step_physics(1 / 60) === 0) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);

    const view = new Float32Array(
      wasm.memory.buffer,
      wasm.get_state_ptr(),
      wasm.get_chip_count() * stride
    );
    const y = view[leaningIdx * stride + 1];
    const rz = view[leaningIdx * stride + 8];

    // +X overhang must dip the +X rim down (negative rz in Euler XZY) by a clear visible angle
    expect(rz).toBeLessThan(-0.14);
    // Tilted edge must never poke beneath the felt surface (y >= half_h + |rz| * R * 0.85)
    expect(y).toBeGreaterThanOrEqual(0.022 + Math.abs(rz) * 0.205 * 0.85);
  });

  it('settles completely to sleep (active=0, events=0, slide=0) after rack shuffle', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    wasm.set_params(-16.8, 0.86, 0.17);

    for (let layer = 0; layer < 8; layer++) {
      wasm.spawn_chip(0.0, 0.022 + layer * 0.044, 2.0, 3, 2);
    }
    wasm.shuffle_group(2);

    let settledFrame = -1;
    let totalAudioEvents = 0;
    for (let frame = 0; frame < 240; frame++) {
      const active = wasm.step_physics(1 / 60);
      totalAudioEvents += wasm.get_audio_event_count();
      if (active === 0) {
        settledFrame = frame;
        break;
      }
    }

    expect(settledFrame).toBeGreaterThan(0);
    expect(settledFrame).toBeLessThan(180);
    expect(totalAudioEvents).toBeGreaterThan(0);

    // After settling, subsequent frames must emit ZERO phantom audio!
    for (let f = 0; f < 30; f++) {
      expect(wasm.step_physics(1 / 60)).toBe(0);
      expect(wasm.get_audio_event_count()).toBe(0);
      expect(wasm.get_felt_slide_energy()).toBe(0);
    }
  });

  it('produces deterministic resting yaw on staging spawns (zero random spin)', async () => {
    const wasm = await loadCompiledWasm();
    const stride = wasm.get_stride();
    const readYaws = () => {
      wasm.clear_group(1);
      wasm.set_staging_target(0, 0.8, 1);
      for (let row = 0; row < 5; row++) {
        wasm.spawn_staging_chip(0.0, 0.022 + row * 0.044, 0.0, 2, 0);
      }
      const view = new Float32Array(
        wasm.memory.buffer,
        wasm.get_state_ptr(),
        wasm.get_chip_count() * stride
      );
      const yaws: number[] = [];
      for (let i = 0; i < wasm.get_chip_count(); i++) {
        yaws.push(view[i * stride + 7]);
      }
      return yaws;
    };

    const first = readYaws();
    const second = readYaws();
    const third = readYaws();
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('gives all 4 chip skins strictly distinct acoustic characters and widely separated frequencies', () => {
    const characters = new Set(CHIP_SKINS.map((s) => s.acoustics.character));
    expect(characters.size).toBe(4);

    const sortedFreqs = CHIP_SKINS.map((s) => s.acoustics.baseFreqHz).sort((a, b) => a - b);
    for (let i = 1; i < sortedFreqs.length; i++) {
      expect(sortedFreqs[i] - sortedFreqs[i - 1]).toBeGreaterThanOrEqual(300);
    }

    const clay = CHIP_SKINS.find((s) => s.id === 'classic-clay')!;
    const brass = CHIP_SKINS.find((s) => s.id === 'obsidian-brass')!;
    expect(brass.acoustics.decaySec).toBeGreaterThan(clay.acoustics.decaySec * 3);
  });

  it('caps voices per frame, throttles rapid physics events, and silences felt slide cleanly', () => {
    const engine = new SoundEngine();

    // Feed 4 simultaneous strong events (2 chip-chip, 1 felt, 1 rail) -> capped at 2 voices/frame
    const burst = new Float32Array([
      AUDIO_EVT_CHIP_CHIP, 3.2, -0.3, 2,
      AUDIO_EVT_CHIP_FELT, 2.8, 0.1, 0,
      AUDIO_EVT_CHIP_RAIL, 2.4, 0.6, 0,
      AUDIO_EVT_CHIP_CHIP, 1.9, 0.2, 4,
    ]);
    const playedFirst = engine.processPhysicsAudio(burst, 4, 1.8);
    expect(playedFirst).toBe(2);
    expect(engine.getLastFeltSlideEnergy()).toBe(1.8);

    // Immediate next-millisecond burst of the same kinds must be throttled!
    const sameKinds = new Float32Array([
      AUDIO_EVT_CHIP_CHIP, 3.0, 0.0, 1,
      AUDIO_EVT_CHIP_FELT, 2.5, 0.0, 0,
    ]);
    expect(engine.processPhysicsAudio(sameKinds, 2, 0.0)).toBe(0);
    expect(engine.getLastFeltSlideEnergy()).toBe(0);

    // Muted engine must emit 0 events and 0 slide energy
    engine.setMuted(true);
    expect(engine.processPhysicsAudio(burst, 4, 3.0)).toBe(0);
    expect(engine.getLastFeltSlideEnergy()).toBe(0);
  });
});
