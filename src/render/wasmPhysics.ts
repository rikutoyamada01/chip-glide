export const AUDIO_EVT_CHIP_CHIP = 1;
export const AUDIO_EVT_CHIP_FELT = 2;
export const AUDIO_EVT_CHIP_RAIL = 3;
export const AUDIO_EVENT_STRIDE = 4;

export interface WasmPhysicsExports {
  memory: WebAssembly.Memory;
  get_state_ptr: () => number;
  get_stride: () => number;
  get_chip_count: () => number;
  get_audio_events_ptr: () => number;
  get_audio_event_count: () => number;
  clear_audio_events: () => void;
  get_felt_slide_energy: () => number;
  set_params: (gravity: number, friction: number, bounce: number) => void;
  set_pot_basin: (cx: number, cz: number, rx: number, rz: number, enabled: number) => void;
  reset_chips: () => void;
  spawn_chip: (x: number, y: number, z: number, denomIdx: number, groupTag: number) => number;
  spawn_staging_chip: (
    offX: number,
    layerY: number,
    offZ: number,
    denomIdx: number,
    dropFromAbove: number
  ) => number;
  set_staging_target: (tx: number, tz: number, active: number) => void;
  launch_chip: (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    denomIdx: number,
    groupTag: number
  ) => number;
  glide_group_to: (
    fromTag: number,
    toTag: number,
    tx: number,
    tz: number,
    power: number,
    avalanche: number
  ) => void;
  shuffle_group: (groupTag: number) => void;
  clear_group: (tag: number) => void;
  step_physics: (dt: number) => number;
  consume_impact_energy: () => number;
}

function resolveDefaultWasmUrl(): string {
  if (typeof window === 'undefined') return './wasm/chip_physics.wasm';
  return /\/app(\/|$)/.test(window.location.pathname)
    ? '../wasm/chip_physics.wasm'
    : './wasm/chip_physics.wasm';
}

export class ChipPhysicsBridge {
  private exports: WasmPhysicsExports | null = null;
  private stateView: Float32Array | null = null;
  private audioView: Float32Array | null = null;
  private stride = 14;

  public async init(wasmUrl = resolveDefaultWasmUrl()): Promise<boolean> {
    try {
      const response = await fetch(wasmUrl);
      const bytes = await response.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      this.exports = instance.exports as unknown as WasmPhysicsExports;
      this.stride = this.exports.get_stride();
      this.refreshViews();
      return true;
    } catch {
      return false;
    }
  }

  private refreshViews(): void {
    if (!this.exports) return;
    const statePtr = this.exports.get_state_ptr();
    this.stateView = new Float32Array(this.exports.memory.buffer, statePtr, 256 * this.stride);
    const audioPtr = this.exports.get_audio_events_ptr();
    this.audioView = new Float32Array(
      this.exports.memory.buffer,
      audioPtr,
      32 * AUDIO_EVENT_STRIDE
    );
  }

  public isReady(): boolean {
    return this.exports !== null && this.stateView !== null;
  }

  public getStride(): number {
    return this.stride;
  }

  public getChipCount(): number {
    return this.exports?.get_chip_count() ?? 0;
  }

  public getStateBuffer(): Float32Array | null {
    if (!this.exports) return null;
    if (!this.stateView || this.stateView.buffer !== this.exports.memory.buffer) {
      this.refreshViews();
    }
    return this.stateView;
  }

  public getAudioEventsBuffer(): Float32Array | null {
    if (!this.exports) return null;
    if (!this.audioView || this.audioView.buffer !== this.exports.memory.buffer) {
      this.refreshViews();
    }
    return this.audioView;
  }

  public getAudioEventCount(): number {
    return this.exports?.get_audio_event_count() ?? 0;
  }

  public clearAudioEvents(): void {
    this.exports?.clear_audio_events();
  }

  public getFeltSlideEnergy(): number {
    return this.exports?.get_felt_slide_energy() ?? 0;
  }

  public setParams(gravity: number, friction: number, bounce: number): void {
    this.exports?.set_params(gravity, friction, bounce);
  }

  public setPotBasin(cx: number, cz: number, rx: number, rz: number, enabled: boolean): void {
    this.exports?.set_pot_basin(cx, cz, rx, rz, enabled ? 1 : 0);
  }

  public reset(): void {
    this.exports?.reset_chips();
  }

  public spawnChip(x: number, y: number, z: number, denomIdx: number, groupTag: number): number {
    return this.exports?.spawn_chip(x, y, z, denomIdx, groupTag) ?? -1;
  }

  public spawnStagingChip(
    offX: number,
    layerY: number,
    offZ: number,
    denomIdx: number,
    dropFromAbove = false
  ): number {
    return (
      this.exports?.spawn_staging_chip(offX, layerY, offZ, denomIdx, dropFromAbove ? 1 : 0) ?? -1
    );
  }

  public setStagingTarget(tx: number, tz: number, active: boolean): void {
    this.exports?.set_staging_target(tx, tz, active ? 1 : 0);
  }

  public launchChip(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    denomIdx: number,
    groupTag: number
  ): number {
    return this.exports?.launch_chip(x, y, z, vx, vy, vz, denomIdx, groupTag) ?? -1;
  }

  public glideGroupTo(
    fromTag: number,
    toTag: number,
    tx: number,
    tz: number,
    power = 3.2,
    avalanche = false
  ): void {
    this.exports?.glide_group_to(fromTag, toTag, tx, tz, power, avalanche ? 1 : 0);
  }

  public shuffleGroup(groupTag: number): void {
    this.exports?.shuffle_group(groupTag);
  }

  public clearGroup(tag: number): void {
    this.exports?.clear_group(tag);
  }

  public step(dt: number): boolean {
    if (!this.exports) return false;
    return this.exports.step_physics(dt) === 1;
  }

  public consumeImpactEnergy(): number {
    return this.exports?.consume_impact_energy() ?? 0;
  }
}
