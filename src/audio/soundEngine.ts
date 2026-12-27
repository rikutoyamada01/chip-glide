import { getChipSkin, DEFAULT_CHIP_SKIN_ID, type ChipAcousticProfile } from '../render/chipSkins';

/**
 * Procedural Web Audio Material-Coupled Chip Sound & Haptics Engine
 * - Distinct physical-modeling synthesis per ChipSkin character (Clay / Ceramic / Brass / Urushi)
 * - Sample-accurate Web Audio scheduling (no runaway timers)
 * - Built-in physics-impact cooldown & burst limiter to make infinite audio buzz impossible
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private profile: ChipAcousticProfile = getChipSkin(DEFAULT_CHIP_SKIN_ID).acoustics;

  // Anti-spam & burst control for physics-driven impacts
  private lastPhysicsImpactMs = 0;
  private physicsBurstCount = 0;
  private pendingTimers = new Set<number>();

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
      this.cancelScheduled();
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public cancelScheduled(): void {
    for (const id of this.pendingTimers) {
      window.clearTimeout(id);
    }
    this.pendingTimers.clear();
  }

  private scheduleTimeout(fn: () => void, delayMs: number): void {
    const id = window.setTimeout(() => {
      this.pendingTimers.delete(id);
      fn();
    }, delayMs);
    this.pendingTimers.add(id);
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
   * Rate-limited entry point specifically for WASM rigid-body impact callbacks.
   * Guarantees crisp natural cascades during motion and strict silence on settled stacks.
   */
  public playPhysicsImpact(energy: number): void {
    if (this.muted || energy < 1.25) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = nowMs - this.lastPhysicsImpactMs;

    // Reset burst counter after brief stillness
    if (dt > 280) {
      this.physicsBurstCount = 0;
    }
    // Never fire faster than ~18 clicks/sec or more than 6 impacts in one continuous burst
    if (dt < 55 || this.physicsBurstCount >= 6) {
      return;
    }

    this.lastPhysicsImpactMs = nowMs;
    this.physicsBurstCount += 1;
    const intensity = Math.min(1.35, Math.max(0.35, (energy - 0.9) * 0.38));
    this.playChipClick(intensity, this.physicsBurstCount);
  }

  /**
   * Sample-accurate two-chip drop-and-clack preview when switching chip skins,
   * so Clay / Ceramic / Brass / Urushi sound unmistakably distinct on first tap.
   */
  public playSkinPreview(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    this.cancelScheduled();
    const t0 = ctx.currentTime + 0.005;
    this.synthesizeChipAt(ctx, t0, 1.0, 0);
    this.synthesizeChipAt(ctx, t0 + 0.115, 0.88, 3);
    this.vibrate([10, 80, 10]);
  }

  /**
   * Material-accurate chip clack with impact energy scaling & stacking pitch climb
   */
  public playChipClick(intensity = 1, stackStep = 0): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    this.synthesizeChipAt(ctx, ctx.currentTime, intensity, stackStep);
    this.vibrate(10);
  }

  private synthesizeChipAt(
    ctx: AudioContext,
    startTime: number,
    intensity: number,
    stackStep: number
  ): void {
    const p = this.profile;
    const jitter = 0.97 + Math.random() * 0.06;
    const climb = Math.pow(1.03, Math.min(stackStep, 12));
    const f1 = p.baseFreqHz * jitter * climb;
    const gainLevel = Math.min(0.34, 0.11 + intensity * 0.14);
    const decay = p.decaySec;

    // 1. Primary modal partial (character-tuned waveform & pitch envelope)
    const osc1 = ctx.createOscillator();
    const osc1Gain = ctx.createGain();
    osc1.type = p.character === 'clay' ? 'triangle' : 'sine';
    osc1.frequency.setValueAtTime(f1, startTime);
    if (p.character === 'clay') {
      // Dry clay drops pitch quickly into a muted knock
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.64, startTime + decay);
    } else if (p.character === 'urushi') {
      // Hollow lacquered wood drops subtly like a woodblock/hyoshigi
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.86, startTime + decay);
    } else {
      // Ceramic & Brass hold rigid modal pitch cleanly
      osc1.frequency.exponentialRampToValueAtTime(f1 * 0.97, startTime + decay);
    }

    osc1Gain.gain.setValueAtTime(0.0001, startTime);
    osc1Gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.0018);
    osc1Gain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay + 0.015);
    osc1.connect(osc1Gain);
    osc1Gain.connect(ctx.destination);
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
    osc2Gain.connect(ctx.destination);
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
      osc3Gain.connect(ctx.destination);
      osc3.start(startTime);
      osc3.stop(startTime + thirdDecay + 0.015);

      // Extra detuned brass partial for unmistakable metallic beating shimmer
      if (p.character === 'brass') {
        const shimmer = ctx.createOscillator();
        const shimmerGain = ctx.createGain();
        shimmer.type = 'sine';
        shimmer.frequency.setValueAtTime(f2 + 11.5, startTime);
        shimmerGain.gain.setValueAtTime(0.0001, startTime);
        shimmerGain.gain.linearRampToValueAtTime(gainLevel * 0.42, startTime + 0.002);
        shimmerGain.gain.exponentialRampToValueAtTime(0.0001, startTime + decay * 1.18);
        shimmer.connect(shimmerGain);
        shimmerGain.connect(ctx.destination);
        shimmer.start(startTime);
        shimmer.stop(startTime + decay * 1.24);
      }
    }

    // 4. Low-end body/table thud (prominent on Clay, Brass, Urushi; light on Ceramic)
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
      thudGain.connect(ctx.destination);
      thud.start(startTime);
      thud.stop(startTime + 0.058);
    }

    // 5. Filtered contact transient click (balanced by noiseMix so material tone is NEVER drowned out!)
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
      nGain.connect(ctx.destination);
      noise.start(startTime);
    }
  }

  /**
   * Tactile riffle-shuffle cascade when the player taps their own chip stack
   */
  public playChipShuffle(): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const t0 = ctx.currentTime + 0.005;
    [0, 0.042, 0.082, 0.125, 0.175].forEach((offset, i) => {
      this.synthesizeChipAt(ctx, t0 + offset, 0.52 + i * 0.08, i);
    });
    this.vibrate([8, 28, 8, 28, 12]);
  }

  /**
   * Felt glide swish
   */
  public playFeltGlide(isAllIn = false): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;
    const now = ctx.currentTime;

    const dur = isAllIn ? 0.34 : 0.18;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, now);
    filter.frequency.exponentialRampToValueAtTime(2400, now + dur);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.value = isAllIn ? 0.26 : 0.14;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);

    this.vibrate(isAllIn ? [20, 30, 50] : 18);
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
   * Dramatic All-In bass thump + cascading material-accurate chips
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
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.38);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.44);

    this.playFeltGlide(true);
    [50, 115, 175, 240, 310].forEach((ms, i) => {
      this.scheduleTimeout(() => this.playChipClick(1.15, i * 2), ms);
    });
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
