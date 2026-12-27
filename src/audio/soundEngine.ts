import { getChipSkin, DEFAULT_CHIP_SKIN_ID, type ChipAcousticProfile } from '../render/chipSkins';

/**
 * Procedural Web Audio Material-Coupled Chip Sound & Haptics Engine
 * Synthesizes dual-partial modal resonance + table body thud + filtered transient click,
 * dynamically shaped by the active ChipSkin's acoustic profile (Clay / Ceramic / Brass / Urushi).
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private profile: ChipAcousticProfile = getChipSkin(DEFAULT_CHIP_SKIN_ID).acoustics;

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

  public setMuted(m: boolean): void {
    this.muted = m;
  }

  public isMuted(): boolean {
    return this.muted;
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
   * Material-accurate chip clack:
   * Layer 1: Primary modal ring (baseFreqHz)
   * Layer 2: Material overtone partial (baseFreqHz * overtoneRatio -> metallic / ceramic / lacquer character)
   * Layer 3: Low felt-table body thud (thudFreqHz)
   * Layer 4: High-frequency impact transient burst (noiseFreqHz / noiseQ)
   */
  public playChipClick(intensity = 1, stackStep = 0): void {
    if (this.muted) return;
    const ctx = this.unlock();
    if (!ctx) return;

    const p = this.profile;
    const now = ctx.currentTime;
    const jitter = 0.965 + Math.random() * 0.07;
    const climb = Math.pow(1.032, Math.min(stackStep, 16));
    const baseFreq = p.baseFreqHz * jitter * climb;
    const gainLevel = Math.min(0.32, 0.085 + intensity * 0.135);
    const decay = p.decaySec;

    // Layer 1: Primary modal body resonance
    const osc1 = ctx.createOscillator();
    const osc1Gain = ctx.createGain();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc1.frequency.exponentialRampToValueAtTime(baseFreq * 0.72, now + decay);

    osc1Gain.gain.setValueAtTime(0.0001, now);
    osc1Gain.gain.linearRampToValueAtTime(gainLevel, now + 0.0018);
    osc1Gain.gain.exponentialRampToValueAtTime(0.0001, now + decay + 0.012);

    osc1.connect(osc1Gain);
    osc1Gain.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + decay + 0.018);

    // Layer 2: Material overtone partial (distinguishes Brass vs Ceramic vs Clay vs Urushi)
    const osc2 = ctx.createOscillator();
    const osc2Gain = ctx.createGain();
    osc2.type = 'sine';
    const overtoneFreq = Math.min(11500, baseFreq * p.overtoneRatio);
    osc2.frequency.setValueAtTime(overtoneFreq, now);
    osc2.frequency.exponentialRampToValueAtTime(overtoneFreq * 0.88, now + decay * 1.15);

    osc2Gain.gain.setValueAtTime(0.0001, now);
    osc2Gain.gain.linearRampToValueAtTime(gainLevel * p.overtoneGain, now + 0.0015);
    osc2Gain.gain.exponentialRampToValueAtTime(0.0001, now + decay * 1.25);

    osc2.connect(osc2Gain);
    osc2Gain.connect(ctx.destination);
    osc2.start(now);
    osc2.stop(now + decay * 1.3);

    // Layer 3: Subtle low-end table weight thud
    if (p.thudGain > 0.01) {
      const thud = ctx.createOscillator();
      const thudGain = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(p.thudFreqHz * jitter, now);
      thud.frequency.exponentialRampToValueAtTime(p.thudFreqHz * 0.48, now + 0.036);
      thudGain.gain.setValueAtTime(0.0001, now);
      thudGain.gain.linearRampToValueAtTime(gainLevel * p.thudGain * 2.1, now + 0.002);
      thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042);
      thud.connect(thudGain);
      thudGain.connect(ctx.destination);
      thud.start(now);
      thud.stop(now + 0.048);
    }

    // Layer 4: Crisp contact transient click
    const noiseLen = Math.floor(ctx.sampleRate * 0.024);
    const buffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (noiseLen * 0.18));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = p.noiseFreqHz * jitter;
    filter.Q.value = p.noiseQ;

    const nGain = ctx.createGain();
    nGain.gain.value = gainLevel * 0.85;
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);

    this.vibrate(10);
  }

  /**
   * Tactile riffle-shuffle cascade when the player taps their own chip stack
   */
  public playChipShuffle(): void {
    if (this.muted) return;
    [0, 38, 72, 108, 152, 196].forEach((ms, i) => {
      window.setTimeout(() => {
        this.playChipClick(0.52 + i * 0.06, i);
      }, ms);
    });
    this.vibrate([8, 28, 8, 28, 12]);
  }

  /**
   * Felt glide swish + clay clatter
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
    gain.gain.value = isAllIn ? 0.28 : 0.16;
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
    gain.gain.linearRampToValueAtTime(0.16, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
    this.vibrate(14);
  }

  /**
   * Subtle crisp tactile click for every UI button press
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
    gain.gain.linearRampToValueAtTime(0.09, now + 0.002);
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
    gain.gain.linearRampToValueAtTime(0.24, now + dur * 0.9);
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
    subGain.gain.linearRampToValueAtTime(0.45, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.44);

    this.playFeltGlide(true);
    [0.05, 0.11, 0.16, 0.22, 0.29].forEach((delay, i) => {
      window.setTimeout(() => this.playChipClick(1.2, i * 2), delay * 1000);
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
