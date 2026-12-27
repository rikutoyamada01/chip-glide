import { describe, expect, it, vi } from 'vitest';
import { CHIP_SKINS } from '../render/chipSkins';
import type { WasmPhysicsExports } from '../render/wasmPhysics';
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

describe('WASM Physics Settling & Material Audio Integrity', () => {
  it('never triggers infinite impacts or loops on resting tall chip stacks', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    // Test with heaviest skin gravity (Obsidian & Brass = -19.2)
    wasm.set_params(-19.2, 0.87, 0.15);

    // Spawn 20-chip multi-barrel resting stack
    for (let layer = 0; layer < 10; layer++) {
      wasm.spawn_chip(-0.4, 0.022 + layer * 0.044, 2.0, 1, 2);
      wasm.spawn_chip(0.4, 0.022 + layer * 0.044, 2.0, 2, 2);
    }

    // Even across 60 frames at slow 30fps dt (0.033s), resting stacks must stay asleep with 0 impacts!
    for (let frame = 0; frame < 60; frame++) {
      const active = wasm.step_physics(1 / 30);
      const impact = wasm.consume_impact_energy();
      expect(active).toBe(0);
      expect(impact).toBe(0);
    }
  });

  it('settles completely to sleep (active=0, impact=0) after glide and shuffle', async () => {
    const wasm = await loadCompiledWasm();
    wasm.reset_chips();
    wasm.set_params(-16.8, 0.86, 0.17);

    for (let layer = 0; layer < 8; layer++) {
      wasm.spawn_chip(0.0, 0.022 + layer * 0.044, 2.0, 3, 2);
    }
    wasm.shuffle_group(2);

    let settledFrame = -1;
    let audibleImpacts = 0;
    for (let frame = 0; frame < 240; frame++) {
      const active = wasm.step_physics(1 / 60);
      const impact = wasm.consume_impact_energy();
      if (impact >= 1.25) audibleImpacts++;
      if (active === 0) {
        settledFrame = frame;
        break;
      }
    }

    expect(settledFrame).toBeGreaterThan(0);
    expect(settledFrame).toBeLessThan(180);
    expect(audibleImpacts).toBeGreaterThan(0);

    // After settling, subsequent frames must emit ZERO phantom impacts!
    for (let f = 0; f < 30; f++) {
      expect(wasm.step_physics(1 / 60)).toBe(0);
      expect(wasm.consume_impact_energy()).toBe(0);
    }
  });

  it('produces deterministic resting yaw on repeated raise preview spawns (zero spin)', async () => {
    const wasm = await loadCompiledWasm();
    const stride = wasm.get_stride();
    const readYaws = () => {
      wasm.clear_group(1);
      for (let row = 0; row < 5; row++) {
        wasm.spawn_chip(-0.16, 0.022 + row * 0.044, 0.8, 2, 1);
      }
      const view = new Float32Array(wasm.memory.buffer, wasm.get_state_ptr(), wasm.get_chip_count() * stride);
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

    // Ensure fundamental frequencies are clearly separated (>= 300Hz apart) so players hear the difference
    const sortedFreqs = CHIP_SKINS.map((s) => s.acoustics.baseFreqHz).sort((a, b) => a - b);
    for (let i = 1; i < sortedFreqs.length; i++) {
      expect(sortedFreqs[i] - sortedFreqs[i - 1]).toBeGreaterThanOrEqual(300);
    }

    // Brass must sustain noticeably longer than dry Clay
    const clay = CHIP_SKINS.find((s) => s.id === 'classic-clay')!;
    const brass = CHIP_SKINS.find((s) => s.id === 'obsidian-brass')!;
    expect(brass.acoustics.decaySec).toBeGreaterThan(clay.acoustics.decaySec * 3);
  });

  it('throttles rapid physics impact callbacks to prevent audio buzz', () => {
    const engine = new SoundEngine();
    const spy = vi.spyOn(engine, 'playChipClick').mockImplementation(() => {});

    // 50 rapid calls within the same millisecond must fire at most once!
    for (let i = 0; i < 50; i++) {
      engine.playPhysicsImpact(2.5);
    }
    expect(spy).toHaveBeenCalledTimes(1);

    // Sub-threshold resting micro-energies never trigger audio
    spy.mockClear();
    engine.playPhysicsImpact(0.4);
    engine.playPhysicsImpact(1.1);
    expect(spy).not.toHaveBeenCalled();
  });
});
