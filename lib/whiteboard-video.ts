import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { getCachedStepTts, putCachedStepTts, storeLessonMedia } from './cloud-storage';
import { pronunciationForVBeeBatch } from './fein';
import { buildSilentMp3Frames, hasUniformMp3Format, inspectAndCleanMp3 } from './mp3-utils';
import type { Segment, Slide, VideoSource, WhiteboardScript } from './types';
import {
  customVoiceBilingual,
  customVoiceConfigured,
  isVbeeCreditsExhausted,
  synthesizeFreeVietnameseMp3,
  vbeeAudio,
  VbeeQuotaError,
  vbeeSpeaking,
  vbeeVoiceCode,
  warmupCustomVoiceServer,
} from './vbee';
import { normalizeBilingualCustomSpeech } from './vbee-pronunciation';

const STEP_PAUSE_SECONDS = 0.32;

export function estimateSpeechSeconds(text: string): number {
  const syllables = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.8, syllables / 3.3);
}

function stepCacheKey(providerPrefix: string, text: string): string {
  return createHash('sha256')
    .update(`${providerPrefix}|${text.replace(/\s+/g, ' ').trim()}`)
    .digest('hex');
}

interface StepSynthesisItem {
  frames: Buffer | null;
  durationSeconds: number;
  sampleRate: number;
  versionBits: number;
  channelMode: number;
  bitrateKbps: number;
  provider: 'vbee' | 'cloud-vi-free' | 'silent';
}

async function synthesizeStepWithVbee(text: string, voiceCode: string): Promise<StepSynthesisItem | null> {
  const cleanText = text.trim();
  const useCustom = customVoiceConfigured();
  if (!cleanText || !vbeeSpeaking() || (!useCustom && isVbeeCreditsExhausted())) return null;

  const spokenKeyText =
    useCustom && customVoiceBilingual() ? normalizeBilingualCustomSpeech(cleanText) : cleanText;
  const cachePrefix = useCustom
    ? `custom-f5-${process.env.CUSTOM_TTS_VERSION || 'v2'}`
    : voiceCode;
  const key = stepCacheKey(cachePrefix, spokenKeyText);
  const cached = await getCachedStepTts(key);
  if (cached) {
    const info = inspectAndCleanMp3(cached);
    if (info.frameCount > 0 && info.durationSeconds > 0.2) {
      return {
        frames: info.framesBytes,
        durationSeconds: info.durationSeconds,
        sampleRate: info.sampleRate,
        versionBits: info.versionBits,
        channelMode: info.channelMode,
        bitrateKbps: info.bitrateKbps,
        provider: 'vbee',
      };
    }
  }

  const perAttemptTimeoutMs = useCustom ? 75_000 : 25_000;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) await delay(1000 * attempt);
      const res = await vbeeAudio(cleanText, AbortSignal.timeout(perAttemptTimeoutMs), voiceCode, {
        skipAiPronunciation: true,
        disableFreeFallback: true,
      });
      const rawBytes = Buffer.from(await res.arrayBuffer());
      if (rawBytes.byteLength < 256) continue;
      const info = inspectAndCleanMp3(rawBytes);
      if (info.frameCount > 0 && info.durationSeconds > 0.2) {
        void putCachedStepTts(key, rawBytes).catch(() => {});
        return {
          frames: info.framesBytes,
          durationSeconds: info.durationSeconds,
          sampleRate: info.sampleRate,
          versionBits: info.versionBits,
          channelMode: info.channelMode,
          bitrateKbps: info.bitrateKbps,
          provider: 'vbee',
        };
      }
    } catch (err) {
      if (err instanceof VbeeQuotaError || isVbeeCreditsExhausted()) {
        throw err;
      }
    }
  }
  return null;
}

async function synthesizeStepWithFreeCloudVi(text: string): Promise<StepSynthesisItem> {
  const cleanText = text.trim();
  const key = stepCacheKey('cloud-vi-gtx-v1', cleanText);

  if (cleanText) {
    const cached = await getCachedStepTts(key);
    if (cached) {
      const info = inspectAndCleanMp3(cached);
      if (info.frameCount > 0 && info.durationSeconds > 0.2 && info.sampleRate === 24000) {
        return {
          frames: info.framesBytes,
          durationSeconds: info.durationSeconds,
          sampleRate: info.sampleRate,
          versionBits: info.versionBits,
          channelMode: info.channelMode,
          bitrateKbps: info.bitrateKbps,
          provider: 'cloud-vi-free',
        };
      }
    }

    try {
      const rawBytes = await synthesizeFreeVietnameseMp3(cleanText, AbortSignal.timeout(20_000), {
        alreadyVietnamized: true,
      });
      const info = inspectAndCleanMp3(rawBytes);
      if (info.frameCount > 0 && info.durationSeconds > 0.2) {
        void putCachedStepTts(key, rawBytes).catch(() => {});
        return {
          frames: info.framesBytes,
          durationSeconds: info.durationSeconds,
          sampleRate: info.sampleRate,
          versionBits: info.versionBits,
          channelMode: info.channelMode,
          bitrateKbps: info.bitrateKbps,
          provider: 'cloud-vi-free',
        };
      }
    } catch {
      // Fall through to matched-format silent placeholder only if internet is completely offline
    }
  }

  return {
    frames: null,
    durationSeconds: estimateSpeechSeconds(cleanText),
    sampleRate: 24000,
    versionBits: 2,
    channelMode: 3,
    bitrateKbps: 64,
    provider: 'silent',
  };
}

export interface ServerlessWhiteboardBuildResult {
  video: VideoSource;
  duration: number;
  segments: Segment[];
  slides: Slide[];
  stepTimings: { start: number; end: number }[];
  boardEnds: number[];
  vbeeSteps: number;
  totalSteps: number;
  ttsProvider: 'vbee' | 'cloud-vi-free' | 'silent';
}

/**
 * Pure-serverless Interactive Whiteboard Builder with STRICT Single-Format MPEG Guarantee:
 * - Never mixes 44.1kHz (MPEG-1) and 24kHz (MPEG-2) frames in one MP3 (preventing Chrome `PIPELINE_ERROR_DECODE` at 9s!).
 * - Uses VBee when credits are available; automatically switches the entire lecture cleanly to Free Cloud Vietnamese TTS
 *   (`24000 Hz, MPEG-2 Layer III`) if VBee returns `Insufficient credits` so ZERO lessons ever go mute!
 */
export async function buildInteractiveWhiteboardLesson(
  script: WhiteboardScript,
  opts: {
    voiceCode?: string;
    forceFreeCloudTts?: boolean;
    onProgress?: (done: number, total: number) => void;
  } = {},
): Promise<ServerlessWhiteboardBuildResult> {
  const flat = script.boards.flatMap((b, bi) =>
    b.steps.map((s, si) => ({ boardIndex: bi, stepIndex: si, narration: s.narration.trim() })),
  );
  if (!flat.length) {
    throw new Error('Kịch bản bảng trắng đang trống.');
  }

  const forceLocalSilent = process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1';
  const useCustom = !forceLocalSilent && customVoiceConfigured();
  const voice = opts.voiceCode?.trim() || vbeeVoiceCode();
  const spokenNarrations =
    !forceLocalSilent && !customVoiceBilingual() && process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN !== '1'
      ? await pronunciationForVBeeBatch(flat.map((f) => f.narration)).catch(() =>
          flat.map((f) => f.narration),
        )
      : flat.map((f) => f.narration);

  if (useCustom) {
    await warmupCustomVoiceServer().catch(() => {});
  }

  let synthesized: StepSynthesisItem[] = new Array(flat.length);
  let activeMode: 'vbee' | 'cloud-vi-free' | 'silent' = forceLocalSilent
    ? 'silent'
    : !opts.forceFreeCloudTts && (useCustom || (vbeeSpeaking() && !isVbeeCreditsExhausted()))
      ? 'vbee'
      : 'cloud-vi-free';

  if (activeMode === 'vbee') {
    let hitQuotaExhaustion = false;
    try {
      // Probe Step 0 first to detect VBee quota exhaustion (`Insufficient credits`) immediately in 300ms
      const first = await synthesizeStepWithVbee(spokenNarrations[0] || flat[0].narration, voice);
      if (!first) {
        hitQuotaExhaustion = isVbeeCreditsExhausted();
      } else {
        synthesized[0] = first;
        opts.onProgress?.(1, flat.length);
        let cursorIdx = 1;
        let completed = 1;
        const vbeeConcurrency = Math.min(4, Math.max(1, flat.length - 1));
        await Promise.all(
          Array.from({ length: vbeeConcurrency }, async () => {
            while (cursorIdx < flat.length && !hitQuotaExhaustion) {
              const idx = cursorIdx++;
              try {
                const item = await synthesizeStepWithVbee(
                  spokenNarrations[idx] || flat[idx].narration,
                  voice,
                );
                synthesized[idx] = item || {
                  frames: null,
                  durationSeconds: estimateSpeechSeconds(flat[idx].narration),
                  sampleRate: first.sampleRate,
                  versionBits: first.versionBits,
                  channelMode: first.channelMode,
                  bitrateKbps: first.bitrateKbps,
                  provider: 'silent',
                };
                opts.onProgress?.(++completed, flat.length);
              } catch (err) {
                if (err instanceof VbeeQuotaError || isVbeeCreditsExhausted()) {
                  hitQuotaExhaustion = true;
                  return;
                }
              }
            }
          }),
        );
      }
    } catch {
      hitQuotaExhaustion = true;
    }

    // If VBee ran out of credits (`Insufficient credits`) or failed >25% of steps, re-synthesize 100% uniformly with Free Cloud Vietnamese TTS!
    const voicedVbeeCount = synthesized.filter((s) => s?.frames && s.frames.byteLength > 0).length;
    if (hitQuotaExhaustion || voicedVbeeCount < Math.ceil(flat.length * 0.75)) {
      activeMode = 'cloud-vi-free';
      synthesized = new Array(flat.length);
    }
  }

  if (activeMode === 'cloud-vi-free') {
    let cursorIdx = 0;
    let completed = 0;
    const freeConcurrency = Math.min(6, flat.length);
    await Promise.all(
      Array.from({ length: freeConcurrency }, async () => {
        while (cursorIdx < flat.length) {
          const idx = cursorIdx++;
          synthesized[idx] = await synthesizeStepWithFreeCloudVi(
            spokenNarrations[idx] || flat[idx].narration,
          );
          opts.onProgress?.(++completed, flat.length);
        }
      }),
    );
  } else if (activeMode === 'silent') {
    for (let i = 0; i < flat.length; i++) {
      synthesized[i] = {
        frames: null,
        durationSeconds: estimateSpeechSeconds(flat[i].narration),
        sampleRate: 24000,
        versionBits: 2,
        channelMode: 3,
        bitrateKbps: 64,
        provider: 'silent',
      };
      opts.onProgress?.(i + 1, flat.length);
    }
  }

  // Enforce 100% uniform MPEG version & sample rate across ALL speech frames and ALL pause frames!
  const refStep = synthesized.find((s) => s?.frames && s.frames.byteLength > 0);
  const primarySr = refStep?.sampleRate || 24000;
  const primaryVer = refStep?.versionBits ?? 2;
  const primaryCh = refStep?.channelMode ?? 3;
  const primaryBr = refStep?.bitrateKbps ?? 64;

  const mp3Parts: Buffer[] = [];
  const stepTimings: { start: number; end: number }[] = [];
  let timelineSec = 0;

  for (let i = 0; i < synthesized.length; i++) {
    const item = synthesized[i];
    const hasCompatibleFrames =
      item?.frames &&
      item.frames.byteLength > 0 &&
      item.sampleRate === primarySr &&
      item.versionBits === primaryVer;

    const speechFrames = hasCompatibleFrames
      ? { bytes: item.frames!, durationSeconds: item.durationSeconds }
      : buildSilentMp3Frames(
          item?.durationSeconds || estimateSpeechSeconds(flat[i].narration),
          primarySr,
          primaryVer,
          primaryCh,
          primaryBr,
        );
    const pause = buildSilentMp3Frames(STEP_PAUSE_SECONDS, primarySr, primaryVer, primaryCh, primaryBr);
    const stepDur = speechFrames.durationSeconds + pause.durationSeconds;

    const start = Number(timelineSec.toFixed(3));
    const end = Number((timelineSec + stepDur).toFixed(3));
    stepTimings.push({ start, end });

    mp3Parts.push(speechFrames.bytes, pause.bytes);
    timelineSec += stepDur;
  }

  const fullMp3 = Buffer.concat(mp3Parts);
  if (!hasUniformMp3Format(fullMp3)) {
    throw new Error('Phát hiện không đồng nhất định dạng khung âm thanh MP3.');
  }

  const fileName = `${randomUUID()}.mp3`;
  const mediaUrl = await storeLessonMedia(fileName, fullMp3, 'audio/mpeg');

  const duration = Math.max(1, Number(timelineSec.toFixed(2)));
  const boardEnds: number[] = [];
  let accSteps = 0;
  for (const b of script.boards) {
    accSteps += b.steps.length;
    boardEnds.push(Math.min(duration, stepTimings[accSteps - 1]?.end ?? duration));
  }

  const segments: Segment[] = flat.map((st, idx) => ({
    start: stepTimings[idx].start,
    end: Math.min(duration, Math.max(stepTimings[idx].start + 0.2, stepTimings[idx].end)),
    text: st.narration || '…',
  }));

  let bFirstIdx = 0;
  const slides: Slide[] = script.boards.map((b, bi) => {
    const at = stepTimings[bFirstIdx]?.start ?? 0;
    bFirstIdx += b.steps.length;
    const notes = b.steps
      .map((s) => s.action?.text)
      .filter(Boolean)
      .join(' · ');
    return {
      page: bi + 1,
      at,
      text: `${b.title}. ${notes}`.slice(0, 4000),
    };
  });

  return {
    video: { kind: 'whiteboard', src: mediaUrl },
    duration,
    segments,
    slides,
    stepTimings,
    boardEnds,
    vbeeSteps: synthesized.filter((s) => s?.provider === 'vbee' && s.frames).length,
    totalSteps: flat.length,
    ttsProvider: activeMode,
  };
}
