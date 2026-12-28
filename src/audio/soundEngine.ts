import { getChipSkin, DEFAULT_CHIP_SKIN_ID, type ChipAcousticProfile } from '../render/chipSkins';
import {
  AUDIO_EVENT_STRIDE,
  AUDIO_EVT_CHIP_CHIP,
  AUDIO_EVT_CHIP_FELT,
  AUDIO_EVT_CHIP_RAIL,
} from '../render/wasmPhysics';

interface PhysicsAcousticCandidate {
  kind: number;
  impulse: number;
  panX: number;
  meta: number;
}

/**
 * Physics-Native Web Audio Material-Coupled Sound & Haptics Engine
 * - Single source of truth: chip clacks, felt landings, rail bumps, and continuous felt slide
 *   are driven directly from C/WASM rigid-body contact events (`processPhysicsAudio`)
 * - Distinct physical-modeling synthesis per ChipSkin character (Clay / Ceramic / Brass / Urushi)
 * - Stereo panning from 3D table X coordinate
 * - Per-kind cooldown & burst limiting to guarantee crisp cascades and strict silence at rest
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private profile: ChipAcousticProfile = getChipSkin(DEFAULT_CHIP_SKIN_ID).acoustics;

  // Per-contact-kind rate limiting & burst control
  private lastKindMs: Record<number, number> = {};
  private kindBurstCount: Record<number, number> = {};
  private lastFeltSlideEnergy = 0;

  // Continuous felt-friction noise synth (lazily allocated on first real slide, silent at rest)
  private feltSlideSource: AudioBufferSourceNode | null = null;
  private feltSlideFilter: BiquadFilterNode | null = null;
  private feltSlideGain: GainNode | null = null;

  public unlock(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        this.ctx = new Ctor();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getContext(): AudioContext | null {
    return this.unlock();
  }

  public setChipAcousticProfile(profile: ChipAcousticProfile): void {
    this.profile = profile;
  }

  public getChipAcousticProfile(): ChipAcousticProfile {
    return this.profile;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (m) {
      this.stopContinuous();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public stopContinuous(): void {
    this.lastFeltSlideEnergy = 0;
    if (this.feltSlideGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.feltSlideGain.gain.cancelScheduledValues(now);
      this.feltSlideGain.gain.setTargetAtTime(0.0001, now, 0.02);
    }
  }

  public getLastFeltSlideEnergy(): number {
    return this.lastFeltSlideEnergy;
  }

  public vibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignored on iOS Safari
      }
    }
  }

  /**
   * Primary simulator audio entry point called once per physics frame with WASM's
   * real rigid-body contact queue and continuous felt-slide energy.
   * Returns how many discrete contact events were synthesized this frame.
   */
  public processPhysicsAudio(
    events: Float32Array | null,
    eventCount: number,
    feltSlideEnergy: number
  ): number {
    const cleanSlide = this.muted ? 0 : Math.max(0, feltSlideEnergy);
    this.updateFeltSlide(cleanSlide);

    if (this.muted || !events || eventCount <= 0) {
      return 0;
    }

    const candidates: PhysicsAcousticCandidate[] = [];
    const safeCount = Math.min(eventCount, Math.floor(events.length / AUDIO_EVENT_STRIDE));
    for (let i = 0; i < safeCount; i++) {
      const base = i * AUDIO_EVENT_STRIDE;
      const kind = Math.round(events[base + 0]);
      const impulse = events[base + 1];
      const panX = events[base + 2];
      const meta = events[base + 3];
      if (impulse >= 0.55) {
        candidates.push({ kind, impulse, panX, meta });
      }
    }
    if (candidates.length === 0) return 0;

    // Sort strongest first and allow at most 2 distinct micro-staggered voices per frame
    candidates.sort((a, b) => b.impulse - a.impulse);
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let played = 0;

    for (let i = 0; i < candidates.length && played < 2; i++) {
      const ev = candidates[i];
      if (!this.allowKindEvent(ev.kind, nowMs)) continue;

      const timeOffset = played * 0.016;
      const intensity = Math.min(1.35, Math.max(0.28, (ev.impulse - 0.4) * 0.34));
      const pan = Math.max(-0.68, Math.min(0.68, ev.panX));

      if (ev.kind === AUDIO_EVT_CHIP_CHIP) {
        this.triggerChipContact(intensity, Math.round(ev.meta), pan, timeOffset);
      } else if (ev.kind === AUDIO_EVT_CHIP_FELT) {
        this.triggerFeltLanding(intensity, pan, timeOffset);
      } else if (ev.kind === AUDIO_EVT_CHIP_RAIL) {
        this.triggerRailBump(intensity, pan, timeOffset);
      } else {
        continue;
      }
      played++;
    }

    return played;
  }

  private allowKindEvent(kind: number, nowMs: number): boolean {
    const minIntervalMs =
      kind === AUDIO_EVT_CHIP_CHIP ? 38 : kind === AUDIO_EVT_CHIP_FELT ? 45 : 65;
    const maxBurst =
      kind === AUDIO_EVT_CHIP_CHIP ? 8 : kind === AUDIO_EVT_CHIP_FELT ? 6 : 4;

    const prevMs = this.lastKindMs[kind] ?? -1e9;
    const dt = nowMs - prevMs;
    if (dt > 260) {
      this.kindBurstCount[kind] = 0;
    }
    const burst = this.kindBurstCount[kind] ?? 0;
    if (dt < minIntervalMs || burst >= maxBurst) {
      return false;
    }
    this.lastKindMs[kind] = nowMs;
    this.kindBurstCount[kind] = burst + 1;
    return true;
  }

  private ensureFeltSlideNode(ctx: AudioContext): void {
    if (this.feltSlideSource && this.feltSlideFilter && this.feltSlideGain) return;

    const durSec = 1.5;
    const len = Math.floor(ctx.sampleRate * durSec);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Warm wool-baize friction noise (lightly integrated pink/brown texture, seamless loop)
    let prev = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      prev = prev * 0.72 + white * 0.28;
      // Gentle crossfade at loop endpoints so there is never a seam click
      const edge = Math.min(i, len - 1 - i);
      const fade = edge < 256 ? edge / 256 : 1;
      data[i] = prev * fade;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1050;
    filter.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime);

    this.feltSlideSource = src;
    this.feltSlideFilter = filter;
    this.feltSlideGain = gain;
  }

  private updateFeltSlide(energy: number): void {
    this.lastFeltSlideEnergy = energy;
    if (energy <= 0.08) {
      if (this.feltSlideGain && this.ctx) {
        this.feltSlideGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
      }
      return;
    }

    // Never force AudioContext creation/resume during silent frames; only drive when already active
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.ensureFeltSlideNode(this.ctx);
    if (!this.feltSlideGain || !this.feltSlideFilter) return;

    const now = this.ctx.currentTime;
    const targetGain = Math.min(0.15, Math.max(0.0001, (energy - 0.06) * 0.05));
    const targetFreq = 760 + Math.min(1, energy / 3.8) * 1420;
    this.feltSlideGain.gain.setTargetAtTime(targetGain, now, 0.025);
    this.feltSlideFilter.frequency.setTargetAtTime(targetFreq, now, 0.035);
  }

  private createPanOutput(ctx: AudioContext, panX: number): AudioNode {
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(panX) > 0.02) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.7, Math.min(0.7, panX));
      panner.connect(ctx.destination);
      return panner;
    }
    return ctx.destination;
  }

  /**
   * Sample-accurate two-chip drop-and-clack preview when switching chip skins,
   * so Clay / Ceramic / Brass / Urushi sound unmistakably distinct on first tap.
   */
  public playSkinPreview(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.005;
    this.synthesizeChipAt(ctx, t0, 1.0, 0, -0.12);
    this.synthesizeChipAt(ctx, t0 + 0.115, 0.88, 3, 0.12);
    this.vibrate([10, 80, 10]);
  }

  /**
   * Material-accurate chip-on-chip clack with impact energy scaling & stacking pitch climb
   */
  public playChipClick(intensity = 1, stackStep = 0, panX = 0): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    this.synthesizeChipAt(ctx, ctx.currentTime, intensity, stackStep, panX);
    this.vibrate(8);
  }

  private triggerChipContact(
    intensity: number,
    stackStep: number,
    panX: number,
    timeOffset: number
  ): void {
    const ctx = this.unlock();
    if (!ctx) return;
    this.synthesizeChipAt(ctx, ctx.currentTime + timeOffset, intensity, stackStep, panX);
    if (intensity > 0.65) this.vibrate(7);
  }

  private triggerFeltLanding(intensity: number, panX: number, timeOffset: number): void {
    const ctx = this.unlock();
    if (!ctx) return;
    this.synthesizeFeltThudAt(ctx, ctx.currentTime + timeOffset, intensity, panX);
  }

  private triggerRailBump(intensity: number, panX: number, timeOffset: number): void {
    const ctx = this.unlock();
    if (!ctx) return;
    this.synthesizeRailBumpAt(ctx, ctx.currentTime + timeOffset, intensity, panX);
  }

  private synthesizeChipAt(
    ctx: AudioContext,
    startTime: number,
    intensity: number,
    stackStep: number,
    panX = 0
  ): void {
    const p = this.profile;
    const out = this.createPanOutput(ctx, panX);
    const jitter = 0.97 + Math.random() * 0.06;
    const climb = Math.pow(1.03, Math.min(Math.max(0, stackStep), 12));
    const f1 = p.baseFreqHz * jitter * climb;
    const gainLevel = Math.min(0.32, 0.09 + intensity * 0.14);
    const decay = p.decaySec;

    // 1. Primary modal partial (character-tuned waveform & pitch envelope)
    const osc1 = ctx.createOscillator();
    const osc1Gain = ctx.createGain();
    osc1.type = p.character === 'clay' ? 'triangle' : 'sine';
    osc1.frequency.setValueAtTime(f1, startTime);
    if (p.character === 'clay') {
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.64, startTime + decay);
    } else if (p.character === 'urushi') {
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.86, startTime + decay);
    } else {
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.97, startTime + decay);
    }

    osc1Gain.gain.setValueAtTime(0.0001, startTime);
    osc1Gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.0018);
    osc1Gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay + 0.015);
    osc1.connect(osc1Gain);
    osc1Gain.connect(out);
    osc1.start(startTime);
    osc1.stop(startTime + decay + 0.025);

    // 2. Secondary material partial
    const osc2 = ctx.createOscillator();
    const osc2Gain = ctx.createGain();
    osc2.type = 'sine';
    const f2 = Math.min(11000, f1 * p.overtoneRatio);
    osc2.frequency.setValueAtTime(f2, startTime);
    osc2.frequency.exponentialRampToValueAtTime(
      f2 * (p.character === 'brass' ? 0.992 : 0.92),
      startTime + decay * 1.1
    );
    osc2Gain.gain.setValueAtTime(0.0001, startTime);
    osc2Gain.gain.linearRampToValueAtTime(gainLevel * p.overtoneGain, startTime + 0.0015);
    osc2Gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay * 1.15);
    osc2.connect(osc2Gain);
    osc2Gain.connect(out);
    osc2.start(startTime);
    osc2.stop(startTime + decay * 1.22);

    // 3. Third modal partial (metallic shimmer for Brass, glassy sparkle for Ceramic, hollow wood formant for Urushi)
    if (p.character !== 'clay') {
      const osc3 = ctx.createOscillator();
      const osc3Gain = ctx.createGain();
      osc3.type = 'sine';
      const f3 = Math.min(12000, f1 * p.thirdRatio);
      osc3.frequency.setValueAtTime(f3, startTime);
      const thirdDecay = p.character === 'brass' ? decay * 1.25 : decay * 0.72;
      const thirdAmp = p.character === 'brass' ? 0.56 : p.character === 'ceramic' ? 0.42 : 0.34;
      osc3Gain.gain.setValueAtTime(0.0001, startTime);
      osc3Gain.gain.linearRampToValueAtTime(gainLevel * thirdAmp, startTime + 0.0012);
      osc3Gain.gain.exponentialRampToValueAtTime(0.0001, startTime + thirdDecay);
      osc3.connect(osc3Gain);
      osc3Gain.connect(out);
      osc3.start(startTime);
      osc3.stop(startTime + thirdDecay + 0.015);

      if (p.character === 'brass') {
        const shimmer = ctx.createOscillator();
        const shimmerGain = ctx.createGain();
        shimmer.type = 'sine';
        shimmer.frequency.setValueAtTime(f2 + 11.5, startTime);
        shimmerGain.gain.setValueAtTime(0.0001, startTime);
        shimmerGain.gain.linearRampToValueAtTime(gainLevel * 0.42, startTime + 0.002);
        shimmerGain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay * 1.18);
        shimmer.connect(shimmerGain);
        shimmerGain.connect(out);
        shimmer.start(startTime);
        shimmer.stop(startTime + decay * 1.24);
      }
    }

    // 4. Low-end body/table thud
    if (p.thudGain > 0.02) {
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(p.thudFreqHz * jitter, startTime);
      thud.frequency.exponentialRampToValueAtTime(p.thudFreqHz * 0.46, startTime + 0.045);
      thudGain.gain.setValueAtTime(0.0001, startTime);
      thudGain.gain.linearRampToValueAtTime(gainLevel * p.thudGain * 1.75, startTime + 0.002);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.052);
      thud.connect(thudGain);
      thudGain.connect(out);
      thud.start(startTime);
      thud.stop(startTime + 0.058);
    }

    // 5. Filtered contact transient click
    if (p.noiseMix > 0.02) {
      const noiseLen = Math.floor(ctx.sampleRate * 0.018);
      const buffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (noiseLen * 0.16));
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = p.noiseFreqHz * jitter;
      filter.Q.value = p.noiseQ;

      const nGain = ctx.createGain();
      nGain.gain.value = gainLevel * p.noiseMix;
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      noise.start(startTime);
    }
  }

  /**
   * Damped wool-baize felt landing thud (distinctly softer & deeper than chip-on-chip clack!)
   */
  private synthesizeFeltThudAt(
    ctx: AudioContext,
    startTime: number,
    intensity: number,
    panX: number
  ): void {
    const out = this.createPanOutput(ctx, panX);
    const p = this.profile;
    const gainLevel = Math.min(0.24, 0.07 + intensity * 0.11);
    const jitter = 0.94 + Math.random() * 0.12;

    // Warm felt-over-wood low thump
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'sine';
    const fStart = (p.character === 'brass' ? 128 : p.character === 'ceramic' ? 168 : 146) * jitter;
    thud.frequency.setValueAtTime(fStart, startTime);
    thud.frequency.exponentialRampToValueAtTime(fStart * 0.42, startTime + 0.052);
    thudGain.gain.setValueAtTime(0.0001, startTime);
    thudGain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.003);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.062);
    thud.connect(thudGain);
    thudGain.connect(out);
    thud.start(startTime);
    thud.stop(startTime + 0.07);

    // Muffled wool fabric contact brush
    const len = Math.floor(ctx.sampleRate * 0.028);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 820 * jitter;
    const nGain = ctx.createGain();
    nGain.gain.value = gainLevel * 0.42;
    src.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    src.start(startTime);
  }

  /**
   * Padded leather/wood table rail cushion bump
   */
  private synthesizeRailBumpAt(
    ctx: AudioContext,
    startTime: number,
    intensity: number,
    panX: number
  ): void {
    const out = this.createPanOutput(ctx, panX);
    const gainLevel = Math.min(0.28, 0.08 + intensity * 0.13);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, startTime);
    osc.frequency.exponentialRampToValueAtTime(74, startTime + 0.065);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.078);
    osc.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + 0.085);
  }

  /**
   * Wooden table double-knock for CHECK
   */
  public playCheckKnock(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;

    [0, 0.12].forEach((offset) => {
      const t = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(210, t);
      osc.frequency.exponentialRampToValueAtTime(88, t + 0.065);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.32, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.085);
    });
    this.vibrate([12, 70, 12]);
  }

  /**
   * Subtle crisp magnetic snap tick when slider hits 1/2 POT or POT
   */
  public playSnapTick(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1480, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.025);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
    this.vibrate(14);
  }

  /**
   * Subtle crisp tactile click for UI button presses
   */
  public playUiTap(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.018);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.025);
    this.vibrate(8);
  }

  /**
   * Rising low-frequency tension swell during the 0.6s ALL-IN charge ("tame")
   */
  public playAllInChargeRiser(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.58;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(62, now);
    osc.frequency.exponentialRampToValueAtTime(195, now + dur);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(220, now);
    lp.frequency.exponentialRampToValueAtTime(900, now + dur);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + dur * 0.9);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.04);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.05);
    this.vibrate([15, 60, 20, 60, 35]);
  }

  /**
   * Dramatic All-In sub-bass impact thump only — all chip clacks, felt slide,
   * and rail bumps are generated natively by the WASM physics solver!
   */
  public playAllInImpact(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;

    const now = ctx.currentTime;
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.36);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.38, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.42);
    this.vibrate([20, 30, 50]);
  }

  public playFoldSlide(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.12);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playPotWin(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const t = ctx.currentTime + i * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
    this.vibrate([15, 40, 25]);
  }
}
