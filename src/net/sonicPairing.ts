/**
 * Sonic Room-ID Pairing (Web Audio FSK Chime + Optional Near-Ultrasound)
 *
 * Per GUIDELINES.md:
 * - Pure ultrasound (15-20kHz) is heavily attenuated on iOS Safari mic filters.
 * - Default mode uses a pleasant high-register chime band (2.4kHz - 4.4kHz)
 *   carrying only a 4-char room code + checksum (~0.9s total).
 * - Optional 'ultrasound' mode uses 14.5kHz - 16.5kHz for quiet rooms.
 */

export type SonicBand = 'chime' | 'ultrasound';

const ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 34 chars (no I/O confusion)
const SYMBOL_DURATION_S = 0.085;

function getFrequencies(band: SonicBand): { preamble: number; base: number; step: number } {
  if (band === 'ultrasound') {
    return { preamble: 14400, base: 14700, step: 55 };
  }
  return { preamble: 2350, base: 2550, step: 52 };
}

function checksumIndex(code: string): number {
  let sum = 0;
  for (let i = 0; i < code.length; i++) {
    const idx = ALPHABET.indexOf(code[i]);
    if (idx >= 0) sum += idx * (i + 1);
  }
  return sum % ALPHABET.length;
}

/**
 * Broadcasts a 4-character room code via Web Audio FSK chime tones.
 */
export async function broadcastRoomCodeSonic(
  audioCtx: AudioContext,
  roomCode: string,
  band: SonicBand = 'chime'
): Promise<void> {
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  const clean = roomCode.toUpperCase().slice(0, 4);
  const full = clean + ALPHABET[checksumIndex(clean)];
  const { preamble, base, step } = getFrequencies(band);

  const tones: number[] = [preamble, preamble + step * 3];
  for (const ch of full) {
    const idx = ALPHABET.indexOf(ch);
    if (idx >= 0) tones.push(base + idx * step);
  }

  const start = audioCtx.currentTime + 0.03;
  tones.forEach((freq, i) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start + i * SYMBOL_DURATION_S);

    const t0 = start + i * SYMBOL_DURATION_S;
    const t1 = t0 + SYMBOL_DURATION_S;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(band === 'ultrasound' ? 0.35 : 0.16, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t1 - 0.005);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t1);
  });

  await new Promise((resolve) =>
    setTimeout(resolve, Math.ceil((tones.length * SYMBOL_DURATION_S + 0.1) * 1000))
  );
}

/**
 * Listens on the microphone (with iOS-friendly raw audio constraints) and decodes
 * incoming FSK room code chimes.
 */
export async function startSonicListener(
  band: SonicBand,
  onRoomCodeDetected: (code: string) => void
): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0.2;
  source.connect(analyser);

  const { preamble, base, step } = getFrequencies(band);
  const freqData = new Float32Array(analyser.frequencyBinCount);
  const binHz = ctx.sampleRate / analyser.fftSize;

  let active = true;
  let captured: number[] = [];
  let inFrame = false;
  let lastSymbol = -1;

  const timer = window.setInterval(() => {
    if (!active) return;
    analyser.getFloatFrequencyData(freqData);

    const minBin = Math.floor((preamble - 100) / binHz);
    const maxBin = Math.min(
      freqData.length - 1,
      Math.ceil((base + ALPHABET.length * step + 150) / binHz)
    );

    let peakBin = -1;
    let peakVal = -62; // dB threshold
    for (let b = minBin; b <= maxBin; b++) {
      if (freqData[b] > peakVal) {
        peakVal = freqData[b];
        peakBin = b;
      }
    }
    if (peakBin < 0) return;

    const peakFreq = peakBin * binHz;
    if (Math.abs(peakFreq - preamble) < step * 0.6) {
      inFrame = true;
      captured = [];
      lastSymbol = -1;
      return;
    }

    if (!inFrame) return;
    const symIdx = Math.round((peakFreq - base) / step);
    if (symIdx >= 0 && symIdx < ALPHABET.length && symIdx !== lastSymbol) {
      lastSymbol = symIdx;
      captured.push(symIdx);
      if (captured.length === 5) {
        const code = captured.slice(0, 4).map((i) => ALPHABET[i]).join('');
        const check = captured[4];
        if (checksumIndex(code) === check) {
          onRoomCodeDetected(code);
        }
        inFrame = false;
        captured = [];
      }
    }
  }, 30);

  return () => {
    active = false;
    window.clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };
}
