export const TARGET_SAMPLE_RATE = 48000;

export interface EncodedStudioWav {
  wavBytes: Uint8Array;
  durationSec: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb: number;
  clipped: boolean;
}

/**
 * Removes DC offset and applies a 2nd-order Butterworth High-Pass Filter at `cutoffHz` (default 75 Hz).
 * Designed specifically for close-talk dynamic cardioid microphones (like Maono PD200X)
 * to strip desk vibrations, stand thumps, and sub-bass P/B plosive wind energy (< 75 Hz)
 * while leaving human vocal fundamentals (85 Hz – 20 kHz) 100% linear and untouched.
 */
export function applyStudioHighPassFilter(
  input: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
  cutoffHz = 75,
): Float32Array {
  const n = input.length;
  if (n === 0) return input;

  // 1. Remove any USB ADC DC bias
  let sum = 0;
  for (let i = 0; i < n; i++) sum += input[i];
  const dcMean = sum / n;

  const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / Math.SQRT2; // Butterworth Q = 1 / sqrt(2)

  const a0 = 1 + alpha;
  const b0 = (1 + cosW0) / 2 / a0;
  const b1 = -(1 + cosW0) / a0;
  const b2 = (1 + cosW0) / 2 / a0;
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;

  const out = new Float32Array(n);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < n; i++) {
    const x0 = input[i] - dcMean;
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Estimates room noise floor (dBFS) from the quietest 20% of 20ms frames in a recording.
 */
export function estimateNoiseFloorDb(pcm: Float32Array, sampleRate = TARGET_SAMPLE_RATE): number {
  const frameLen = Math.max(128, Math.floor(sampleRate * 0.02));
  const frameCount = Math.floor(pcm.length / frameLen);
  if (frameCount < 3) return -65.0;

  const frameRms: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    let sq = 0;
    const base = f * frameLen;
    for (let i = 0; i < frameLen; i++) {
      const s = pcm[base + i];
      sq += s * s;
    }
    frameRms.push(Math.sqrt(sq / frameLen));
  }
  frameRms.sort((a, b) => a - b);
  const quietCount = Math.max(1, Math.floor(frameRms.length * 0.2));
  let quietMean = 0;
  for (let i = 0; i < quietCount; i++) quietMean += frameRms[i];
  quietMean /= quietCount;
  return Number((20 * Math.log10(Math.max(1e-5, quietMean))).toFixed(1));
}

/**
 * Resamples to 48,000 Hz, checks raw hardware clipping BEFORE filtering, optionally applies 75 Hz
 * dynamic-mic rumble/plosive high-pass filter, trims leading/trailing silence using 20ms RMS windows
 * (keeping a natural 150ms breathing pad + 15ms cosine edge fade for Flow-Matching alignment),
 * and encodes lossless 16-bit Mono PCM RIFF WAVE.
 */
export function trimAndEncodeStudioWav48k(
  chunks: Float32Array[],
  inputSampleRate: number,
  options: { enableHighPass75Hz?: boolean } = {},
): EncodedStudioWav {
  const enableHighPass = options.enableHighPass75Hz !== false;
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const merged = new Float32Array(totalLen);
  let offset = 0;
  let rawPeak = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > rawPeak) rawPeak = a;
    }
  }

  // Resample to exact 48000 Hz if browser hardware ran at 44100 Hz
  let pcm: Float32Array = merged;
  if (inputSampleRate !== TARGET_SAMPLE_RATE && merged.length > 0) {
    const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
    const outLen = Math.floor(merged.length / ratio);
    pcm = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const s0 = merged[i0] ?? 0;
      const s1 = merged[Math.min(merged.length - 1, i0 + 1)] ?? 0;
      pcm[i] = s0 + (s1 - s0) * frac;
    }
  }

  if (enableHighPass && pcm.length > 0) {
    pcm = applyStudioHighPassFilter(pcm, TARGET_SAMPLE_RATE, 75);
  }

  const noiseFloorDb = estimateNoiseFloorDb(pcm, TARGET_SAMPLE_RATE);
  const noiseLinear = Math.pow(10, noiseFloorDb / 20);

  // 20ms RMS window voice boundary detection (immune to 1-sample mouse/button clicks)
  const winSize = Math.floor(TARGET_SAMPLE_RATE * 0.02); // 960 samples
  const voiceRmsGate = Math.max(0.006, Math.min(0.025, noiseLinear * 3.0));
  const numWins = Math.floor(pcm.length / winSize);

  let firstWin = 0;
  let lastWin = Math.max(0, numWins - 1);
  if (numWins > 4) {
    const winRms = new Float32Array(numWins);
    for (let w = 0; w < numWins; w++) {
      let sq = 0;
      const base = w * winSize;
      for (let i = 0; i < winSize; i++) {
        const s = pcm[base + i];
        sq += s * s;
      }
      winRms[w] = Math.sqrt(sq / winSize);
    }
    while (firstWin < numWins && winRms[firstWin] < voiceRmsGate) firstWin++;
    while (lastWin > firstWin && winRms[lastWin] < voiceRmsGate) lastWin--;
  }

  const padSamples = Math.floor(TARGET_SAMPLE_RATE * 0.15); // 150ms breathing pad
  const startIdx = Math.max(0, firstWin * winSize - padSamples);
  const endIdx = Math.min(pcm.length, (lastWin + 1) * winSize + padSamples);
  const trimmed =
    endIdx > startIdx + Math.floor(TARGET_SAMPLE_RATE * 0.25)
      ? pcm.slice(startIdx, endIdx)
      : pcm.slice();

  // Smooth 15ms cosine fade-in / fade-out at clip boundaries to guarantee zero clicks
  const fadeSamples = Math.min(Math.floor(TARGET_SAMPLE_RATE * 0.015), Math.floor(trimmed.length / 8));
  for (let i = 0; i < fadeSamples; i++) {
    const w = 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
    trimmed[i] *= w;
    trimmed[trimmed.length - 1 - i] *= w;
  }

  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const a = Math.abs(trimmed[i]);
    if (a > peak) peak = a;
    sumSq += trimmed[i] * trimmed[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, trimmed.length));
  const effectivePeak = Math.max(peak, rawPeak >= 0.985 ? rawPeak : peak);
  const peakDb = Number((20 * Math.log10(Math.max(1e-5, effectivePeak))).toFixed(1));
  const rmsDb = Number((20 * Math.log10(Math.max(1e-5, rms))).toFixed(1));
  const clipped = rawPeak >= 0.985 || peak >= 0.985;

  // Gentle headroom-safe peak normalization toward -3.5 dBFS (0.668) when clean & unclipped
  const targetPeak = 0.668;
  const gain =
    !clipped && peak > 0.035 && peak < targetPeak ? Math.min(2.8, targetPeak / peak) : 1;

  const dataBytes = trimmed.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (pos: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM = 1
  view.setUint16(22, 1, true); // Mono = 1
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let bytePos = 44;
  for (let i = 0; i < trimmed.length; i++) {
    const sample = Math.max(-1, Math.min(1, trimmed[i] * gain));
    view.setInt16(bytePos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    bytePos += 2;
  }

  return {
    wavBytes: new Uint8Array(buf),
    durationSec: Number((trimmed.length / TARGET_SAMPLE_RATE).toFixed(2)),
    peakDb,
    rmsDb,
    noiseFloorDb,
    clipped,
  };
}

export function classifyMicrophoneLabel(label: string): {
  isMaonoPd200x: boolean;
  isExternalUsbOrPro: boolean;
  isBuiltInOrBluetoothWarning: boolean;
} {
  const lower = (label || '').toLowerCase();
  const isMaonoPd200x = /maono|pd200/i.test(lower);
  const isBuiltInOrBluetoothWarning =
    !isMaonoPd200x &&
    /realtek|microphone array|internal|built-in|macbook|iphone microphone|airpods|hands-free|headset|bluetooth|webcam/i.test(
      lower,
    );
  const isExternalUsbOrPro =
    isMaonoPd200x || /usb|dynamic|shure|rode|fifine|samson|audio-technica|focusrite|scarlett|elgato/i.test(lower);
  return { isMaonoPd200x, isExternalUsbOrPro, isBuiltInOrBluetoothWarning };
}
