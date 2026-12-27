import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_FEIN_VOICE_ID } from './fein-voice-profiles';
import { consumePrewarmedClauseAudio, setPrewarmedClauseAudio, splitFastSpokenClauses } from './fein-global-ticket';
import { formatServerTimingHeader, recordLatencyEvent } from './latency-telemetry';
import { customVoiceUrl } from './vbee';
import { normalizeBilingualCustomSpeech } from './vbee-pronunciation';

export const FEIN_GPU_TTS_PROTOCOL = 'verified-speaker-v1';

export class FeinGpuTtsError extends Error {
  constructor(message: string, readonly retryable = false) {
    super(message);
  }
}

// Share one bounded concurrency pool across Next.js route bundles on the app instance.
const globalState = globalThis as typeof globalThis & {
  __roleFlipFeinGpu?: {
    active: number;
    live: Array<() => void>;
    waiters: Array<() => void>;
    pending: Map<string, Promise<Buffer>>;
    holdStartedAt: number;
  };
};
const queue = globalState.__roleFlipFeinGpu ??= {
  active: 0,
  live: [] as Array<() => void>,
  waiters: [] as Array<() => void>,
  pending: new Map(),
  holdStartedAt: 0,
};

export function feinGpuConcurrency(): number {
  const raw = Number.parseInt(process.env.CUSTOM_TTS_CONCURRENCY || '', 10);
  if (!Number.isFinite(raw) || raw < 1) return 1;
  return Math.min(40, raw);
}

let gpuEndpointCursor = 0;

function customVoiceEndpoints(): string[] {
  const rawList = (process.env.CUSTOM_TTS_URLS || '')
    .split(/[\s,;]+/)
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter((u) => /^https?:\/\//i.test(u));
  const primary = customVoiceUrl();
  const all = primary ? [primary, ...rawList] : rawList;
  return Array.from(new Set(all));
}

/** Someone talking to Fein goes ahead of every lecture that is rendered in the background. */
async function withGpuSlot<T>(live: boolean, fn: () => Promise<T>): Promise<T> {
  if (queue.active < feinGpuConcurrency()) queue.active += 1;
  else await new Promise<void>((resolve) => (live ? queue.live : queue.waiters).push(resolve));
  try {
    return await fn();
  } finally {
    // The slot is handed over as it is, so a newcomer cannot take it from the one who waited.
    const next = queue.live.shift() ?? queue.waiters.shift();
    if (next) next();
    else queue.active -= 1;
  }
}

export function feinGpuSpeech(text: string, opts: { nfeStep?: number; format?: 'wav' | 'mp3' } = {}) {
  const endpoints = customVoiceEndpoints();
  if (!endpoints.length || process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1') {
    return Promise.reject(new FeinGpuTtsError('Chưa cấu hình máy chủ GPU giọng Khánh Linh.'));
  }
  const spoken = normalizeBilingualCustomSpeech(text);
  const nfeStep = opts.nfeStep ?? 16;
  const format = opts.format ?? 'mp3';
  const key = JSON.stringify([endpoints[0], nfeStep, format, spoken]);
  const existing = queue.pending.get(key);
  if (existing) return existing;

  const job = withGpuSlot(opts.format === 'wav', async () => {
    const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
    const tStart = Date.now();
    const startEp = gpuEndpointCursor++ % endpoints.length;
    for (let attempt = 0; ; attempt++) {
      const base = endpoints[(startEp + attempt) % endpoints.length];
      try {
        const res = await fetch(`${base}/v1/tts`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            text: spoken,
            voice_id: DEFAULT_FEIN_VOICE_ID,
            strict_voice: true,
            nfe_step: nfeStep,
            response_format: format,
          }),
          // The inference deadline starts after the request reaches the front of the queue.
          signal: AbortSignal.timeout(240_000),
          cache: 'no-store',
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          throw new FeinGpuTtsError(
            `GPU Khánh Linh trả lỗi HTTP ${res.status}.`,
            res.status === 429 || res.status >= 500,
          );
        }
        if (
          res.headers.get('X-Fein-Voice-Id') !== DEFAULT_FEIN_VOICE_ID ||
          res.headers.get('X-Fein-Voice-Verification') !== FEIN_GPU_TTS_PROTOCOL
        ) {
          await res.body?.cancel().catch(() => {});
          throw new FeinGpuTtsError('GPU chưa xác nhận âm thanh được tạo bằng giọng Khánh Linh.');
        }
        const audio = Buffer.from(await res.arrayBuffer());
        if (audio.byteLength <= 256) throw new FeinGpuTtsError('GPU Khánh Linh trả về âm thanh trống.', true);
        const queueMs = Number(res.headers.get('X-Fein-Queue-Ms'));
        const inferMs = Number(res.headers.get('X-Fein-Infer-Ms'));
        recordLatencyEvent({
          route: 'fein-gpu-tts',
          ttsQueueMs: Number.isFinite(queueMs) ? queueMs : undefined,
          ttsInferMs: Number.isFinite(inferMs) ? inferMs : undefined,
          totalMs: Date.now() - tStart,
          format,
          nfeStep,
          cacheHit: false,
        });
        return audio;
      } catch (error) {
        const failure = error instanceof FeinGpuTtsError
          ? error
          : new FeinGpuTtsError('Mất kết nối hoặc hết thời gian chờ phản hồi từ GPU Khánh Linh.', true);
        if (!failure.retryable || attempt >= 10) throw failure;
        await delay(Math.min(15_000, 2_000 * (attempt + 1)));
      }
    }
  }).finally(() => queue.pending.delete(key));
  queue.pending.set(key, job);
  return job;
}

export function feinGpuAudioResponse(audio: Buffer, timing?: Record<string, number | undefined>) {
  // Auto-detect RIFF WAV (zero-ffmpeg 24kHz fast path) vs MP3 (backward-compatible with older GPU containers)
  const isWav = audio.byteLength >= 12 && audio.subarray(0, 4).toString('ascii') === 'RIFF' && audio.subarray(8, 12).toString('ascii') === 'WAVE';
  const serverTiming = timing ? formatServerTimingHeader(timing) : '';
  return new Response(new Uint8Array(audio), {
    headers: {
      'Content-Type': isWav ? 'audio/wav' : 'audio/mpeg',
      'Cache-Control': 'private, no-store',
      'X-TTS-Provider': isWav ? 'custom-bilingual-wav24k' : 'custom-bilingual',
      'X-Fein-Voice-Id': DEFAULT_FEIN_VOICE_ID,
      ...(serverTiming ? { 'Server-Timing': serverTiming } : {}),
    },
  });
}

export function prewarmSpokenTextClauses(text: string): void {
  if (!text.trim() || !customVoiceUrl()) return;
  for (const clause of splitFastSpokenClauses(text).slice(0, 2)) {
    if (consumePrewarmedClauseAudio(clause)) continue;
    setPrewarmedClauseAudio(clause, feinGpuSpeech(clause, { nfeStep: 16, format: 'wav' }).catch(() => null));
  }
}

export function holdGpuForCourseQueue() {
  const base = customVoiceUrl();
  const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
  if (!base || !apiKey || Date.now() - queue.holdStartedAt < 45_000) return;
  const started = Date.now();
  queue.holdStartedAt = started;
  void fetch(`${base}/v1/hold`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(150_000),
    cache: 'no-store',
  }).then(async (res) => {
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }).catch((error: unknown) => {
    if (queue.holdStartedAt === started) queue.holdStartedAt = 0;
    console.warn('[course-gpu] Không giữ được GPU:', error instanceof Error ? error.message : error);
  });
}
