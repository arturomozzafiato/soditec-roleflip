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

let lastWarmupPingAt = 0;
export async function warmupCustomVoiceServer(): Promise<boolean> {
  const base = customVoiceUrl();
  if (!base) return false;
  const now = Date.now();
  if (now - lastWarmupPingAt < 30_000) return true;
  lastWarmupPingAt = now;
  const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
  try {
    const res = await fetch(`${base}/warmup`, {
      method: 'GET',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: AbortSignal.timeout(45_000),
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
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

  const cleanFrames: Buffer[] = [];
  for (const part of parts) {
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
    cleanFrames.push(partBuf);
  }
  return Buffer.concat(cleanFrames);
}

export async function vbeeAudio(
  text: string,
  signal: AbortSignal,
  preferredVoice?: string,
  opts?: { skipAiPronunciation?: boolean; disableFreeFallback?: boolean; stream?: boolean; nfeStep?: number },
) {
  const customBase = customVoiceUrl();
  const targetVoiceId = preferredVoice ? normalizeFeinVoiceId(preferredVoice) : DEFAULT_FEIN_VOICE_ID;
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
            nfe_step: opts?.nfeStep ?? 32,
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]),
          cache: 'no-store',
        });
        if (customRes.ok && customRes.body) {
          return new Response(customRes.body, {
            headers: {
              'Content-Type': customRes.headers.get('content-type') || 'audio/mpeg',
              'Cache-Control': 'private, no-store',
              'X-TTS-Provider': opts?.stream ? 'custom-bilingual-stream' : 'custom-bilingual',
              'X-Fein-Voice-Id': targetVoiceId,
            },
          });
        }
        await customRes.body?.cancel().catch(() => {});
        // 404 means this teammate's voice anchor has not been recorded yet -> fall through immediately to fallback voice
        if (customRes.status === 404 || ![429, 500, 502, 503, 504].includes(customRes.status)) break;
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
    const chunks: Buffer[] = [];
    for (const part of parts) {
      let partData: Buffer | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await fetch('https://api.vbee.vn/v1/tts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + credentials.token,
            'App-Id': credentials.appId,
          },
          body: JSON.stringify({ text: part, mode: 'sync', outputFormat: 'mp3', voiceCode }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
        });

        const ct = response.headers.get('content-type') || '';
        if (response.ok && !ct.includes('json')) {
          const data = Buffer.from(await response.arrayBuffer());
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
          const errText = await response.text().catch(() => '');
          if (/insufficient\s+credits|out\s+of\s+credits|quota/i.test(errText)) {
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
      chunks.push(partData);
    }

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
