import { createHash, randomUUID } from 'node:crypto';
import { getCachedStepTts, putCachedStepTts, storeLessonMedia } from './cloud-storage';
import { courseTasksEnabled } from './course-tasks';
import { buildSilentMp3Frames, hasUniformMp3Format, inspectAndCleanMp3 } from './mp3-utils';
import { ensureSeekableMp3 } from './mp3-xing';
import type { Segment, Slide, VideoSource, WhiteboardScript } from './types';
import { DEFAULT_FEIN_VOICE_ID } from './fein-voice-profiles';
import { FEIN_GPU_TTS_PROTOCOL, FeinGpuTtsError, feinGpuConcurrency, feinGpuSpeech } from './fein-gpu-tts';
import { normalizeBilingualCustomSpeech } from './vbee-pronunciation';

const STEP_PAUSE_SECONDS = 0.32;

export const COURSE_LECTURE_DURATION = { min: 6 * 60, max: 30 * 60 };

export function isCourseLectureDuration(seconds: number): boolean {
  return seconds >= COURSE_LECTURE_DURATION.min && seconds <= COURSE_LECTURE_DURATION.max;
}

export class CourseLectureDurationError extends Error {
  constructor(readonly seconds: number, title?: string) {
    super(`${title ? `«${title}»: ` : ''}Video dài ${Math.floor(seconds / 60)} phút ${Math.floor(seconds % 60)} giây. Bài giảng cần dài khoảng 10–20 phút (chấp nhận 6–30 phút).`);
  }
}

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
}

function lessonFeinVoiceVersion() {
  return [FEIN_GPU_TTS_PROTOCOL, DEFAULT_FEIN_VOICE_ID, process.env.CUSTOM_TTS_VERSION || 'unversioned', '16-cbr'].join('|');
}

async function synthesizeStep(text: string): Promise<StepSynthesisItem> {
  const key = stepCacheKey(lessonFeinVoiceVersion(), normalizeBilingualCustomSpeech(text));
  const cached = await getCachedStepTts(key).catch(() => null);
  const existing = cached && inspectAndCleanMp3(cached);
  const rawBytes = cached && existing && existing.frameCount > 0 && existing.durationSeconds > 0.2
    ? cached
    : await feinGpuSpeech(text, { nfeStep: 16, format: 'mp3' });
  const info = inspectAndCleanMp3(rawBytes);
  if (info.frameCount === 0 || info.durationSeconds <= 0.2) {
    throw new FeinGpuTtsError('GPU Khánh Linh trả về âm thanh MP3 không hợp lệ.', true);
  }
  if (rawBytes !== cached) await putCachedStepTts(key, rawBytes).catch(() => {});
  return {
    frames: info.framesBytes,
    durationSeconds: info.durationSeconds,
    sampleRate: info.sampleRate,
    versionBits: info.versionBits,
    channelMode: info.channelMode,
    bitrateKbps: info.bitrateKbps,
  };
}

export interface ServerlessWhiteboardBuildResult {
  video: VideoSource;
  duration: number;
  segments: Segment[];
  slides: Slide[];
  stepTimings: { start: number; end: number }[];
  boardEnds: number[];
  feinVoiceVersion?: string;
}

export async function buildInteractiveWhiteboardLesson(
  script: WhiteboardScript,
  opts: { onProgress?: (done: number, total: number) => void; requireCourseDuration?: boolean; maxStepConcurrency?: number } = {},
): Promise<ServerlessWhiteboardBuildResult> {
  const flat = script.boards.flatMap((b, bi) =>
    b.steps.map((s, si) => ({ boardIndex: bi, stepIndex: si, narration: s.narration.trim() })),
  );
  if (!flat.length) {
    throw new Error('Kịch bản bảng trắng đang trống.');
  }

  const managed = courseTasksEnabled();
  const forceLocalSilent = process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1' && !managed;
  const synthesized: Array<StepSynthesisItem | null> = Array.from({ length: flat.length }, () => null);
  const perLessonCap = opts.maxStepConcurrency && opts.maxStepConcurrency >= 1 ? opts.maxStepConcurrency : feinGpuConcurrency();
  const stepConcurrency = forceLocalSilent ? 1 : Math.min(perLessonCap, feinGpuConcurrency(), flat.length);
  let cursor = 0;
  let completed = 0;
  const workers = await Promise.allSettled(
    Array.from({ length: Math.max(1, stepConcurrency) }, async () => {
      while (cursor < flat.length) {
        const idx = cursor++;
        const step = flat[idx];
        synthesized[idx] = !forceLocalSilent && step.narration ? await synthesizeStep(step.narration) : null;
        completed += 1;
        opts.onProgress?.(completed, flat.length);
      }
    }),
  );
  for (const worker of workers) {
    if (worker.status === 'rejected') throw worker.reason;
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

    if (item && !hasCompatibleFrames) {
      throw new Error('Định dạng âm thanh GPU không đồng nhất giữa các đoạn lời giảng.');
    }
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

  const duration = Math.max(1, Number(timelineSec.toFixed(2)));
  if (opts.requireCourseDuration && !isCourseLectureDuration(duration)) {
    throw new CourseLectureDurationError(duration);
  }
  const rawMp3 = Buffer.concat(mp3Parts);
  if (!hasUniformMp3Format(rawMp3)) {
    throw new Error('Phát hiện không đồng nhất định dạng khung âm thanh MP3.');
  }
  const fullMp3 = Buffer.from(ensureSeekableMp3(rawMp3).bytes);

  const fileName = `${randomUUID()}.mp3`;
  const mediaUrl = await storeLessonMedia(fileName, fullMp3, 'audio/mpeg', { requireCloud: managed });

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
    feinVoiceVersion: forceLocalSilent ? undefined : lessonFeinVoiceVersion(),
  };
}
