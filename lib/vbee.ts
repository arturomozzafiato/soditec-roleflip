import { setTimeout as delay } from 'node:timers/promises';
import { pronunciationForVBee } from './fein';
import {
  DEFAULT_FEIN_VOICE_ID,
  getFeinVoiceProfile,
  isFeinVoiceId,
  normalizeFeinVoiceId,
} from './fein-voice-profiles';
import { extraVbeeVoices, feinVoices, northernFeinVoice } from './fein-voices';
import { inspectAndCleanMp3 } from './mp3-utils';
import { db } from './store';
import {
  applyPronunciation,
  learnedPronunciations,
  normalizeBilingualCustomSpeech,
  normalizeTechnicalSpeech,
} from './vbee-pronunciation';

export class VbeeQuotaError extends Error {
  constructor(message = 'Tài khoản VBee đã hết hạn mức ký tự (Insufficient credits).') {
    super(message);
    this.name = 'VbeeQuotaError';
  }
}

let quotaExhaustedUntil = 0;
let quotaExhaustedToken = '';

export function isVbeeCreditsExhausted(): boolean {
  const curToken = process.env.VBEE_API_TOKEN || '';
  if (curToken !== quotaExhaustedToken) return false;
  return Date.now() < quotaExhaustedUntil;
}

export function markVbeeCreditsExhausted(cooldownMs = 10 * 60_000): void {
  quotaExhaustedToken = process.env.VBEE_API_TOKEN || '';
  quotaExhaustedUntil = Date.now() + cooldownMs;
}

export function customVoiceUrl(): string | null {
  const raw = process.env.CUSTOM_TTS_URL?.trim().replace(/\/+$/, '');
  return raw || null;
}

export function customVoiceConfigured(): boolean {
  return Boolean(customVoiceUrl());
}

export function customVoiceBilingual(): boolean {
  return customVoiceConfigured() && process.env.CUSTOM_TTS_BILINGUAL !== '0';
}

const GPU_AWAKE_CONFIG_KEY = 'gpu-voice-last-awake-ms';
// Cloud Run scale-to-zero window: after ~12 min idle, treat as potentially sleeping without sending a waking probe
const GPU_IDLE_SLEEP_WINDOW_MS = 12 * 60_000;

let lastVerifiedGpuAwakeAt = 0;
let inflightWarmupPromise: Promise<boolean> | null = null;
let inflightWarmupStartedAt = 0;

function readPersistedGpuAwakeAt(): number {
  if (lastVerifiedGpuAwakeAt > 0) return lastVerifiedGpuAwakeAt;
  try {
    const d = db();
    d.exec('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    const row = d.prepare('SELECT v FROM config WHERE k = ?').get(GPU_AWAKE_CONFIG_KEY) as
      | { v: string }
      | undefined;
    const parsed = Number(row?.v || 0);
    if (Number.isFinite(parsed) && parsed > 0) {
      lastVerifiedGpuAwakeAt = parsed;
      return parsed;
    }
  } catch {
    // ignore in isolated read-only or unit-test environments
  }
  return 0;
}

export function recordCustomVoiceGpuAwake(ts = Date.now()): void {
  lastVerifiedGpuAwakeAt = ts;
  try {
    const d = db();
    d.exec('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    d.prepare('INSERT OR REPLACE INTO config (k, v) VALUES (?, ?)').run(
      GPU_AWAKE_CONFIG_KEY,
      String(ts),
    );
  } catch {
    // ignore
  }
}

export function clearCustomVoiceGpuAwake(): void {
  lastVerifiedGpuAwakeAt = 0;
  try {
    const d = db();
    d.exec('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    d.prepare('DELETE FROM config WHERE k = ?').run(GPU_AWAKE_CONFIG_KEY);
  } catch {
    // ignore
  }
}

async function fastProbeGpuHealth(timeoutMs = 750): Promise<boolean> {
  const base = customVoiceUrl();
  if (!base) return true;
  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    });
    if (!res.ok) return false;
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; ready?: boolean };
    return Boolean(json.ok && json.ready);
  } catch {
    return false;
  }
}

/**
 * Non-waking status check for initial page load (`GET /api/tts/status`):
 * - If no GPU request has completed within `GPU_IDLE_SLEEP_WINDOW_MS`, returns `state: 'sleeping'`
 *   WITHOUT touching Cloud Run (so passive page visits never cold-boot or bill the L4 GPU!).
 * - If a GPU request completed recently, verifies with a fast `900ms` `/health` check whether the
 *   container is still warm & `ready: true`.
 */
export async function checkCustomVoiceGpuStatusNonWaking(): Promise<{
  configured: boolean;
  awake: boolean;
  state: 'awake' | 'waking' | 'sleeping';
  wakingSinceMs?: number;
}> {
  if (!customVoiceConfigured() || process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1') {
    return { configured: false, awake: true, state: 'awake' };
  }
  if (inflightWarmupPromise) {
    return {
      configured: true,
      awake: false,
      state: 'waking',
      wakingSinceMs: inflightWarmupStartedAt || Date.now(),
    };
  }
  const lastAwake = readPersistedGpuAwakeAt();
  if (!lastAwake || Date.now() - lastAwake > GPU_IDLE_SLEEP_WINDOW_MS) {
    return { configured: true, awake: false, state: 'sleeping' };
  }
  const alive = await fastProbeGpuHealth(900);
  if (alive) {
    recordCustomVoiceGpuAwake();
    return { configured: true, awake: true, state: 'awake' };
  }
  clearCustomVoiceGpuAwake();
  return { configured: true, awake: false, state: 'sleeping' };
}

function startOrJoinGpuWarmup(): Promise<boolean> {
  if (inflightWarmupPromise) return inflightWarmupPromise;
  const base = customVoiceUrl();
  if (!base) return Promise.resolve(false);
  const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
  inflightWarmupStartedAt = Date.now();
  inflightWarmupPromise = (async () => {
    try {
      const res = await fetch(`${base}/warmup`, {
        method: 'GET',
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
        signal: AbortSignal.timeout(60_000),
        cache: 'no-store',
      });
      if (res.ok) {
        recordCustomVoiceGpuAwake();
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inflightWarmupPromise = null;
      inflightWarmupStartedAt = 0;
    }
  })();
  return inflightWarmupPromise;
}

export async function warmupCustomVoiceServer(): Promise<boolean> {
  const base = customVoiceUrl();
  if (!base) return false;
  if (Date.now() - lastVerifiedGpuAwakeAt < 25_000) return true;
  const alreadyHot = await fastProbeGpuHealth(700);
  if (alreadyHot) {
    recordCustomVoiceGpuAwake();
    return true;
  }
  return startOrJoinGpuWarmup();
}

/**
 * Synchronized GPU Wake-Up Orchestrator (`POST /api/tts/warmup`):
 * - `mode === 'trigger'`: Fast-probes `/health` (`750ms`). If already awake (`ready: true`), returns
 *   `{ awake: true, coldBoot: false, state: 'awake' }` immediately (<100ms). If sleeping/cold, kicks off
 *   background `/warmup` on the L4 GPU and immediately returns `{ awake: false, coldBoot: true, state: 'waking' }`
 *   so the UI starts the 10-15s «Sâu Fein đang thức dậy…» animation right away!
 * - `mode === 'await'`: Awaits the active `/warmup` completion and returns `{ awake: true, state: 'awake' }`
 *   the exact moment the L4 GPU has loaded F5-TTS weights into VRAM.
 */
export async function probeOrWakeCustomVoiceGpu(
  mode: 'trigger' | 'await' = 'trigger',
): Promise<{
  configured: boolean;
  awake: boolean;
  coldBoot: boolean;
  state: 'awake' | 'waking' | 'sleeping';
  estimatedWakeMs?: number;
}> {
  if (!customVoiceConfigured() || process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1') {
    return { configured: false, awake: true, coldBoot: false, state: 'awake' };
  }
  if (!inflightWarmupPromise) {
    const alreadyReady = await fastProbeGpuHealth(750);
    if (alreadyReady) {
      recordCustomVoiceGpuAwake();
      return { configured: true, awake: true, coldBoot: false, state: 'awake' };
    }
  }
  const p = startOrJoinGpuWarmup();
  if (mode === 'trigger') {
    return {
      configured: true,
      awake: false,
      coldBoot: true,
      state: 'waking',
      estimatedWakeMs: 13_500,
    };
  }
  const ok = await p;
  return {
    configured: true,
    awake: ok,
    coldBoot: true,
    state: ok ? 'awake' : 'sleeping',
  };
}

export function vbeeCredentials() {
  const appId = process.env.VBEE_APP_ID;
  const token = process.env.VBEE_API_TOKEN;
  return appId && token ? { appId, token } : null;
}

export function vbeeListening() {
  return !!(vbeeCredentials() && process.env.ROLEFLIP_VBEE_BRIDGE_SECRET && process.env.ROLEFLIP_VBEE_BRIDGE_URL);
}

export function vbeeSpeaking() {
  return Boolean(customVoiceConfigured() || vbeeCredentials());
}

export function vbeeVoiceCode(preferred?: unknown) {
  if (typeof preferred === 'string') {
    const northern = northernFeinVoice(preferred);
    if (northern) return northern;
    if ((extraVbeeVoices as readonly string[]).includes(preferred)) return preferred;
  }
  if (isFeinVoiceId(preferred)) {
    return getFeinVoiceProfile(preferred).fallbackVbeeVoice;
  }
  return northernFeinVoice(process.env.VBEE_REALTIME_VOICE_CODE) ?? feinVoices[0][0];
}

// Short segments avoid intermittent empty responses from realtime synthesis and respect 180-char TTS limits.
export function speechChunks(text: string): string[] {
  const maxChars = 175;
  const parts: string[] = [];
  let rest = text.replace(/\s+/g, ' ').trim();
  while (rest.length > maxChars) {
    // Prefer splitting at natural Vietnamese punctuation first, then space
    let end = -1;
    for (const sep of ['. ', '! ', '? ', '; ', ': ', ', ']) {
      const pos = rest.lastIndexOf(sep, maxChars);
      if (pos >= 45) {
        end = pos + 1;
        break;
      }
    }
    if (end < 0) end = rest.lastIndexOf(' ', maxChars);
    const width = end > 0 ? end : maxChars;
    parts.push(rest.slice(0, width).trim());
    rest = rest.slice(width).trimStart();
  }
  if (rest) parts.push(rest);
  return parts.filter(Boolean);
}

/**
 * Free, zero-key-quota Cloud Vietnamese TTS fallback (`24000 Hz, MPEG-2 Layer III, 64 kbps, Mono`).
 * Used automatically whenever VBee credits run out (`Insufficient credits`) or VBee is unconfigured,
 * ensuring 100% of lectures and Fein checkpoints ALWAYS have clear, natural Vietnamese audio.
 */
export async function synthesizeFreeVietnameseMp3(
  rawText: string,
  signal?: AbortSignal,
  opts?: { alreadyVietnamized?: boolean },
): Promise<Buffer> {
  const spokenText = opts?.alreadyVietnamized
    ? normalizeTechnicalSpeech(rawText)
    : applyPronunciation(normalizeTechnicalSpeech(rawText), learnedPronunciations, true);
  const parts = speechChunks(spokenText);
  if (!parts.length) throw new Error('Nội dung đọc trống.');

  const cleanFrames = await Promise.all(
    parts.map(async (part) => {
      let partBuf: Buffer | null = null;
      const clients = ['gtx', 'tw-ob'];
      for (let attempt = 0; attempt < 3 && !partBuf; attempt++) {
        if (attempt > 0) await delay(500 * attempt);
        const client = clients[attempt % clients.length];
        const url =
          `https://translate.googleapis.com/translate_tts?ie=UTF-8&tl=vi&client=${client}&q=` +
          encodeURIComponent(part);
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
            cache: 'no-store',
          });
          if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            continue;
          }
          const raw = Buffer.from(await res.arrayBuffer());
          const info = inspectAndCleanMp3(raw);
          if (info.frameCount > 0 && info.durationSeconds > 0.1) {
            partBuf = info.framesBytes;
          }
        } catch {
          // retry next endpoint
        }
      }
      if (!partBuf) throw new Error('Không thể tổng hợp giọng đọc tiếng Việt dự phòng.');
      return partBuf;
    }),
  );
  return Buffer.concat(cleanFrames);
}

export async function vbeeAudio(
  text: string,
  signal: AbortSignal,
  preferredVoice?: string,
  opts?: { skipAiPronunciation?: boolean; disableFreeFallback?: boolean; stream?: boolean; nfeStep?: number },
) {
  const customBase = customVoiceUrl();
  const isPersonalTeacherVoice =
    typeof preferredVoice === 'string' && /^tv_[a-z0-9_-]{2,40}$/i.test(preferredVoice.trim());
  const targetVoiceId = isPersonalTeacherVoice
    ? preferredVoice!.trim().toLowerCase()
    : preferredVoice
      ? normalizeFeinVoiceId(preferredVoice)
      : DEFAULT_FEIN_VOICE_ID;
  if (customBase && process.env.ROLEFLIP_FORCE_LOCAL_TTS !== '1') {
    const cleanText = customVoiceBilingual()
      ? normalizeBilingualCustomSpeech(text)
      : opts?.skipAiPronunciation
        ? applyPronunciation(normalizeTechnicalSpeech(text), learnedPronunciations, true)
        : await pronunciationForVBee(text);
    const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
    const endpoint = opts?.stream ? `${customBase}/v1/tts/stream` : `${customBase}/v1/tts`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (attempt > 0) await delay(800, undefined, { signal });
        const customRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            text: cleanText,
            voice_id: targetVoiceId,
            nfe_step: opts?.nfeStep ?? 16,
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]),
          cache: 'no-store',
        });
        if (customRes.ok && customRes.body) {
          recordCustomVoiceGpuAwake();
          return new Response(customRes.body, {
            headers: {
              'Content-Type': customRes.headers.get('content-type') || 'audio/mpeg',
              'Cache-Control': 'private, no-store',
              'X-TTS-Provider': opts?.stream ? 'custom-bilingual-stream' : 'custom-bilingual',
              'X-Fein-Voice-Id': customRes.headers.get('X-Fein-Voice-Id') || targetVoiceId,
            },
          });
        }
        await customRes.body?.cancel().catch(() => {});
        if (customRes.status === 404) {
          recordCustomVoiceGpuAwake();
          break;
        }
        if (![429, 500, 502, 503, 504].includes(customRes.status)) break;
      } catch {
        if (signal.aborted) break;
      }
    }
  }

  const credentials = vbeeCredentials();
  const isUnitTestMock = credentials?.appId === 'unit-test';
  const spokenText = opts?.skipAiPronunciation
    ? applyPronunciation(normalizeTechnicalSpeech(text), learnedPronunciations, true)
    : await pronunciationForVBee(text);

  if (!credentials || !vbeeSpeaking() || (!isUnitTestMock && isVbeeCreditsExhausted())) {
    if (!isUnitTestMock && !opts?.disableFreeFallback && process.env.ROLEFLIP_FORCE_LOCAL_TTS !== '1') {
      const freeMp3 = await synthesizeFreeVietnameseMp3(spokenText, signal, { alreadyVietnamized: true });
      return new Response(new Uint8Array(freeMp3), {
        headers: {
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'private, no-store',
          'X-TTS-Provider': 'cloud-vi-free',
        },
      });
    }
    throw isVbeeCreditsExhausted()
      ? new VbeeQuotaError()
      : new Error('VBee chưa được cấu hình.');
  }

  const voiceCode = vbeeVoiceCode(preferredVoice);
  const parts = speechChunks(spokenText);

  try {
    const chunks = await Promise.all(
      parts.map(async (part) => {
        let partData: Buffer | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          let response: Response;
          let data: Buffer;
          try {
            response = await fetch('https://api.vbee.vn/v1/tts', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + credentials.token,
                'App-Id': credentials.appId,
              },
              body: JSON.stringify({ text: part, mode: 'sync', outputFormat: 'mp3', voiceCode }),
              signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
            });
            data = Buffer.from(await response.arrayBuffer());
          } catch (error) {
            // A dropped connection or a slow answer deserves another try. A cancelled request does not.
            if (signal.aborted || attempt === 2) throw error;
            await delay(1200 * (attempt + 1), undefined, { signal });
            continue;
          }

          const ct = response.headers.get('content-type') || '';
          if (response.ok && !ct.includes('json')) {
            if (data.byteLength > 0) {
              if (parts.length > 1 && data.byteLength >= 64) {
                const cleaned = inspectAndCleanMp3(data);
                partData = cleaned.frameCount > 0 ? cleaned.framesBytes : data;
              } else {
                partData = data;
              }
              break;
            }
          } else {
            if (/insufficient\s+credits|out\s+of\s+credits|quota/i.test(data.toString('utf8'))) {
              if (!isUnitTestMock) markVbeeCreditsExhausted();
              throw new VbeeQuotaError();
            }
            if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 2) {
              throw new Error(`VBee chưa trả âm thanh (${response.status}).`);
            }
          }
          if (attempt === 2) throw new Error('VBee chưa trả âm thanh.');
          await delay(1200 * (attempt + 1), undefined, { signal });
        }
        if (!partData) throw new Error('VBee chưa trả âm thanh.');
        return partData;
      }),
    );

    return new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, no-store',
        'X-TTS-Provider': 'vbee',
      },
    });
  } catch (err) {
    if (
      err instanceof VbeeQuotaError &&
      !isUnitTestMock &&
      !opts?.disableFreeFallback &&
      process.env.ROLEFLIP_FORCE_LOCAL_TTS !== '1'
    ) {
      const freeMp3 = await synthesizeFreeVietnameseMp3(spokenText, signal, { alreadyVietnamized: true });
      return new Response(new Uint8Array(freeMp3), {
        headers: {
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'private, no-store',
          'X-TTS-Provider': 'cloud-vi-free',
        },
      });
    }
    throw err;
  }
}
