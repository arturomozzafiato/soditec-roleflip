/**
 * Pure DSP Prosody (Pitch F0 & Energy Contour) Turn-Taking Analyzer.
 * Differentiates between:
 *   1. `falling_complete`: pitch drops toward the end of the phrase + clean energy drop
 *      -> keep the ultra-fast `380ms` wait time (zero added latency!).
 *   2. `hesitation_hum`: sustained monotone voiced filler ("ờờờ...", "ừmmm...")
 *      -> extend wait to `>= 1250ms` even if Chrome STT stripped the filler word!
 *   3. `flat_or_rising`: suspended/continuing pitch contour or hanging vocal energy
 *      -> extend wait to `>= 920ms` so natural mid-thought pauses never cut off.
 *
 * Works identically in Node.js tests (via `pushPcmFrame` with synthetic Float32Array PCM)
 * and in the browser (via `startMicProsodyMonitor` attaching a lightweight passive WebAudio AnalyserNode).
 */

export interface ProsodyFrame {
  ts: number;
  rms: number;
  zcr: number;
  f0: number | null; // Hz (75..380) when voiced, else null
  voiced: boolean;
}

export type ProsodyVerdict = 'falling_complete' | 'hesitation_hum' | 'flat_or_rising' | 'insufficient_data';

export interface ProsodyAssessment {
  verdict: ProsodyVerdict;
  hesitationHum: boolean;
  tailF0Mean: number | null;
  windowF0Mean: number | null;
  f0SlopeHzPerSec: number | null;
  energyRatio: number;
}

/** Lightweight time-domain autocorrelation pitch estimator (75–380 Hz). */
export function estimatePitchAutocorrelation(samples: Float32Array, sampleRate: number): number | null {
  const n = samples.length;
  if (n < 256 || sampleRate < 8000) return null;

  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;

  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i] - mean;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < 0.01) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / 380));
  const maxLag = Math.min(n - 2, Math.floor(sampleRate / 75));
  if (maxLag <= minLag) return null;

  let bestLag = -1;
  let bestCorr = 0;
  // Normalize autocorrelation against zero-lag energy over overlapping region
  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let e0 = 0;
    let e1 = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = samples[i] - mean;
      const b = samples[i + lag] - mean;
      cross += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    const denom = Math.sqrt(e0 * e1);
    const corr = denom > 1e-8 ? cross / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorr < 0.58) return null;
  return sampleRate / bestLag;
}

export class ProsodyTurnAnalyzer {
  private frames: ProsodyFrame[] = [];
  private noiseFloorSum = 0;
  private noiseFloorCount = 0;
  private noiseFloor = 0.008;
  private readonly windowMs = 1400;

  reset(): void {
    this.frames = [];
    this.noiseFloorSum = 0;
    this.noiseFloorCount = 0;
    this.noiseFloor = 0.008;
  }

  pushPcmFrame(samples: Float32Array, sampleRate: number, nowMs: number): ProsodyFrame {
    const n = samples.length;
    let sq = 0;
    let zc = 0;
    for (let i = 0; i < n; i++) {
      const v = samples[i];
      sq += v * v;
      if (i > 0 && ((v >= 0 && samples[i - 1] < 0) || (v < 0 && samples[i - 1] >= 0))) {
        zc++;
      }
    }
    const rms = n > 0 ? Math.sqrt(sq / n) : 0;
    const zcr = n > 1 ? zc / (n - 1) : 0;

    if (this.noiseFloorCount < 4) {
      this.noiseFloorSum += rms;
      this.noiseFloorCount++;
      this.noiseFloor = Math.max(0.005, Math.min(0.025, this.noiseFloorSum / this.noiseFloorCount));
    }

    const speechThresh = Math.max(0.014, Math.min(0.036, this.noiseFloor * 2.2));
    const isEnergetic = rms > speechThresh;
    const f0 = isEnergetic && zcr < 0.28 ? estimatePitchAutocorrelation(samples, sampleRate) : null;
    const voiced = isEnergetic && f0 !== null;

    const frame: ProsodyFrame = { ts: nowMs, rms, zcr, f0, voiced };
    this.frames.push(frame);
    const cutoff = nowMs - this.windowMs;
    while (this.frames.length > 0 && this.frames[0].ts < cutoff) {
      this.frames.shift();
    }
    return frame;
  }

  evaluate(): ProsodyAssessment {
    const voicedFrames = this.frames.filter((f): f is ProsodyFrame & { f0: number } => f.voiced && f.f0 !== null);
    if (voicedFrames.length < 4) {
      return {
        verdict: 'insufficient_data',
        hesitationHum: false,
        tailF0Mean: null,
        windowF0Mean: null,
        f0SlopeHzPerSec: null,
        energyRatio: 0,
      };
    }

    const allF0 = voicedFrames.map((f) => f.f0);
    const windowF0Mean = allF0.reduce((a, b) => a + b, 0) / allF0.length;

    const lastVoicedTs = voicedFrames[voicedFrames.length - 1].ts;
    const tailFrames = voicedFrames.filter((f) => lastVoicedTs - f.ts <= 360);
    const tailF0Mean = tailFrames.reduce((a, b) => a + b.f0, 0) / tailFrames.length;
    const tailDurationMs = tailFrames.length >= 2 ? tailFrames[tailFrames.length - 1].ts - tailFrames[0].ts : 0;

    // Linear regression slope (Hz/s) over recent voiced segment (up to last 700ms)
    const slopeFrames = voicedFrames.filter((f) => lastVoicedTs - f.ts <= 700);
    let f0SlopeHzPerSec: number | null = null;
    if (slopeFrames.length >= 3) {
      const t0 = slopeFrames[0].ts;
      const xs = slopeFrames.map((f) => (f.ts - t0) / 1000);
      const ys = slopeFrames.map((f) => f.f0);
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0;
      let den = 0;
      for (let i = 0; i < xs.length; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) * (xs[i] - mx);
      }
      f0SlopeHzPerSec = den > 1e-6 ? num / den : 0;
    }

    // Coefficient of variation for tail F0 (low variance over >= 220ms -> sustained monotone hum "ờờờ...")
    const tailVar =
      tailFrames.reduce((s, f) => s + (f.f0 - tailF0Mean) ** 2, 0) / Math.max(1, tailFrames.length);
    const tailCv = Math.sqrt(tailVar) / Math.max(1, tailF0Mean);
    const hasTailSilence = this.frames.length > 0 && this.frames[this.frames.length - 1].ts - lastVoicedTs >= 250;
    const meanRms = this.frames.reduce((s, f) => s + f.rms, 0) / Math.max(1, this.frames.length);
    const lastRms = this.frames[this.frames.length - 1]?.rms ?? 0;
    const energyRatio = meanRms > 1e-6 ? lastRms / meanRms : 0;

    // 1. Sustained monotone hesitation hum ("ờờờ..." / "ừmmm...")
    const isFalling =
      (tailF0Mean <= windowF0Mean * 0.91) || (f0SlopeHzPerSec !== null && f0SlopeHzPerSec <= -22);
    const hesitationHum =
      tailFrames.length >= 4 &&
      tailDurationMs >= 220 &&
      tailCv < 0.065 &&
      !isFalling;

    if (hesitationHum) {
      return {
        verdict: 'hesitation_hum',
        hesitationHum: true,
        tailF0Mean,
        windowF0Mean,
        f0SlopeHzPerSec,
        energyRatio,
      };
    }

    // 2. Clean falling intonation -> speaker finished sentence!
    if (isFalling && (hasTailSilence || energyRatio < 0.7)) {
      return {
        verdict: 'falling_complete',
        hesitationHum: false,
        tailF0Mean,
        windowF0Mean,
        f0SlopeHzPerSec,
        energyRatio,
      };
    }

    // 3. Flat or rising pitch contour -> speaker likely pausing mid-thought
    if (tailF0Mean >= windowF0Mean * 0.96 && (f0SlopeHzPerSec === null || f0SlopeHzPerSec > -10)) {
      return {
        verdict: 'flat_or_rising',
        hesitationHum: false,
        tailF0Mean,
        windowF0Mean,
        f0SlopeHzPerSec,
        energyRatio,
      };
    }

    return {
      verdict: isFalling ? 'falling_complete' : 'insufficient_data',
      hesitationHum: false,
      tailF0Mean,
      windowF0Mean,
      f0SlopeHzPerSec,
      energyRatio,
    };
  }

  /**
   * Adjusts `computeSpeechEndWaitMs(transcript, lastSegmentIsFinal)` using real-time pitch & energy contour.
   * Falling intonation keeps the fast `380ms` wait untouched!
   */
  adjustWaitMs(baseWaitMs: number, lastSegmentIsFinal: boolean): number {
    if (!lastSegmentIsFinal) return baseWaitMs;
    const assessment = this.evaluate();
    if (assessment.verdict === 'hesitation_hum') {
      return Math.max(baseWaitMs, 1250);
    }
    if (assessment.verdict === 'flat_or_rising') {
      return Math.max(baseWaitMs, 920);
    }
    // `falling_complete` or `insufficient_data` -> keep exact fast baseline (e.g. 380ms)
    return baseWaitMs;
  }
}

export interface MicProsodyMonitor {
  analyzer: ProsodyTurnAnalyzer;
  stop: () => void;
}

/**
 * Attaches a passive WebAudio AnalyserNode (`fftSize=1024`, ~35ms poll) to monitor pitch & energy contour
 * alongside `SpeechRecognition` or `MediaRecorder`. Fails gracefully to no-op if WebAudio is unavailable.
 */
export async function startMicProsodyMonitor(existingStream?: MediaStream): Promise<MicProsodyMonitor> {
  const analyzer = new ProsodyTurnAnalyzer();
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return { analyzer, stop: () => {} };
  }

  let ownStream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
    ctx = null;
    if (ownStream) {
      ownStream.getTracks().forEach((t) => t.stop());
      ownStream = null;
    }
  };

  try {
    const stream = existingStream ?? (await navigator.mediaDevices?.getUserMedia({ audio: true }));
    if (!stream || stopped) {
      if (!existingStream && stream) stream.getTracks().forEach((t) => t.stop());
      return { analyzer, stop };
    }
    if (!existingStream) ownStream = stream;

    ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    void ctx.resume().catch(() => {});

    const samples = new Float32Array(analyser.fftSize);
    timer = window.setInterval(() => {
      if (stopped || !ctx || ctx.state === 'closed') return;
      analyser.getFloatTimeDomainData(samples);
      analyzer.pushPcmFrame(samples, ctx.sampleRate, performance.now());
    }, 35);
  } catch {
    stop();
  }

  return { analyzer, stop };
}
