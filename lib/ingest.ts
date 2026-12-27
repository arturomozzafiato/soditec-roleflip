import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import type { Segment, Slide, VideoSource } from './types';
import { LocalSpeechError, localSpeechAvailable, localTranscription } from './local-speech';
import { demo } from './demo';
import { latexDemo } from './latex-demo';
import {
  aiLectureTranscript,
  geminiLectureConfigured,
  googleLectureConfigured,
  type TranscribeEngine,
} from './google-transcript';

import { getDataDirectory } from './store';
import { getR2Config, r2PutObject } from './cloud-storage';

const MiB = 1024 * 1024;
const pdfLimit = 12 * MiB;
const transcriptLimit = 250_000;
const providerLimit = 25_000_000;
/** Cloud Run refuses request bodies over 32 MiB before they reach this app. */
const requestLimit = process.env.K_SERVICE ? 31 * MiB : 213 * MiB;
export const videoLimitMb = process.env.K_SERVICE ? 30 : 200;
const videoLimit = videoLimitMb * MiB;
export const ingestLimit = requestLimit;
export const voiceLimit = 8 * MiB;
export const mediaDirectory = () =>
  path.resolve(process.env.ROLEFLIP_DATA_DIR || getDataDirectory(), 'media');

export class IngestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export function ingestErrorResponse(error: unknown) {
  const known = error instanceof IngestError || error instanceof LocalSpeechError;
  return Response.json(
    { error: known ? error.message : 'Không thể xử lý dữ liệu. Hãy thử lại.' },
    { status: known ? error.status : 500, headers: { 'Cache-Control': 'no-store' } },
  );
}

/** Enforce the limit even on chunked bodies before parsing multipart fields. */
export async function boundedForm(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit)
    throw new IngestError('Tệp tải lên vượt quá dung lượng cho phép.', 413);
  const contentType = request.headers.get('content-type') || '';
  if (!request.body || !contentType.toLowerCase().startsWith('multipart/form-data'))
    throw new IngestError('Cần gửi biểu mẫu kèm tệp.');
  let bytes = 0;
  const body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > limit) throw new IngestError('Tệp tải lên vượt quá dung lượng cho phép.', 413);
        controller.enqueue(chunk);
      },
    }),
  );
  try {
    return await new Response(body, { headers: { 'content-type': contentType } }).formData();
  } catch {
    if (bytes > limit) throw new IngestError('Tệp tải lên vượt quá dung lượng cho phép.', 413);
    throw new IngestError('Biểu mẫu tải lên bị lỗi. Hãy chọn lại tệp.');
  }
}

export function youtubeId(input: string) {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new IngestError('Hãy nhập liên kết video YouTube đầy đủ.');
  }
  let id: string | null = null;
  const host = url.hostname.toLowerCase();
  if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.port) {
    if (host === 'youtu.be') id = url.pathname.slice(1);
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(host)) {
      if (url.pathname === '/watch') id = url.searchParams.get('v');
      else id = url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)\/?$/)?.[1] || null;
    }
  }
  if (!id || !/^[\w-]{11}$/.test(id))
    throw new IngestError('Liên kết cần trỏ đến một video YouTube cụ thể.');
  return id;
}

const timestamp = '(?:\\d+:)?\\d+:\\d{2}(?:[.,]\\d{1,3})?';
const range = new RegExp(
  '^\\[?(' + timestamp + ')\\s*(?:-->|[-–—])\\s*(' + timestamp + ')\\]?\\s*(.*)$',
);
const point = new RegExp('^\\[?(' + timestamp + ')\\]?(?:\\s*[:|–—-]\\s*|\\s+)(.+)$');
const captionTiming = new RegExp('^' + timestamp + '\\s*-->\\s*' + timestamp, 'm');
function seconds(value: string) {
  const parts = value.replace(',', '.').split(':').map(Number);
  if (parts.at(-1)! >= 60 || (parts.length === 3 && parts[1] >= 60))
    throw new IngestError('Mốc thời gian không hợp lệ.');
  return parts.reduce((sum, part) => sum * 60 + part, 0);
}
function captionText(value: string) {
  return value
    .replace(
      /<\/?(?:b|i|u|ruby|rt|c(?:\.[\w-]+)*|v|lang)(?:\s+[^>]*)?>|<(?:\d+:)?\d+:\d{2}\.\d{3}>/gi,
      '',
    )
    .replace(
      /&(?:amp|lt|gt|quot|apos|nbsp|#39);/g,
      (token) =>
        ({
          '&amp;': '&',
          '&lt;': '<',
          '&gt;': '>',
          '&quot;': '"',
          '&apos;': "'",
          '&nbsp;': ' ',
          '&#39;': "'",
        })[token] || token,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseTranscript(input: string, duration: number | null = null): Segment[] {
  if (input.length > transcriptLimit)
    throw new IngestError('Lời giảng quá dài (tối đa 250.000 ký tự).', 413);
  const source = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!source) throw new IngestError('Hãy thêm lời giảng có mốc thời gian.');
  const cues: { start: number; end: number | null; text: string }[] = [];
  if (/^WEBVTT(?:\s|$)/.test(source) || captionTiming.test(source)) {
    for (const block of source.split(/\n\s*\n/)) {
      const lines = block.trim().split('\n');
      if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
      const index = lines[0].includes('-->') ? 0 : 1;
      const times = range.exec(lines[index] || '');
      if (!times || !lines[index].includes('-->'))
        throw new IngestError('Định dạng SRT/VTT chưa đúng. Hãy kiểm tra thời gian của mỗi đoạn.');
      const body = captionText(lines.slice(index + 1).join(' '));
      if (body) cues.push({ start: seconds(times[1]), end: seconds(times[2]), text: body });
    }
  } else {
    for (const [index, line] of source.split('\n').entries()) {
      if (!line.trim()) continue;
      const explicit = range.exec(line.trim());
      const instant = point.exec(line.trim());
      if (explicit && explicit[3].trim()) {
        cues.push({ start: seconds(explicit[1]), end: seconds(explicit[2]), text: explicit[3].trim() });
      } else if (instant) {
        cues.push({ start: seconds(instant[1]), end: null, text: instant[2].trim() });
      } else {
        throw new IngestError(`Dòng ${index + 1} cần có mốc và lời giảng, ví dụ “00:15 Nội dung”.`);
      }
    }
  }
  if (!cues.length) throw new IngestError('Không tìm thấy lời giảng có mốc thời gian.');
  if (cues.length > 5000) throw new IngestError('Tối đa 5.000 đoạn lời giảng cho mỗi bài.', 413);
  return cues.map((cue, index) => {
    const end = cue.end ?? cues[index + 1]?.start ?? duration;
    if (end === null)
      throw new IngestError(
        'Hãy nhập thời lượng video hoặc ghi cả mốc đầu và cuối của dòng cuối, ví dụ “[02:00 - 02:20] Nội dung”.',
      );
    if (
      cue.start > (cues[index + 1]?.start ?? Infinity) ||
      end <= cue.start ||
      (duration !== null && (cue.start >= duration || end > duration + 0.05))
    ) {
      throw new IngestError(`Hãy kiểm tra thứ tự, thời lượng và mốc kết thúc ở đoạn ${index + 1}.`);
    }
    return { start: cue.start, end: duration === null ? end : Math.min(duration, end), text: cue.text };
  });
}

/** Read atom headers only, including when a recorder puts moov after the video data. */
export async function mp4Duration(file: Blob): Promise<number | null> {
  let sawFtyp = false;
  let sawMoov = false;
  let result: number | null = null;
  async function scan(from: number, to: number, nested: boolean) {
    let offset = from;
    let count = 0;
    while (offset + 8 <= to && count++ < 4096) {
      const header = Buffer.from(await file.slice(offset, offset + 48).arrayBuffer());
      const type = header.toString('ascii', 4, 8);
      const shortSize = header.readUInt32BE(0);
      const headerSize = shortSize === 1 ? 16 : 8;
      if (header.length < headerSize) break;
      const size =
        shortSize === 0 ? to - offset : shortSize === 1 ? Number(header.readBigUInt64BE(8)) : shortSize;
      if (!Number.isSafeInteger(size) || size < headerSize || offset + size > to) break;
      if (!nested && type === 'ftyp' && size >= headerSize + 8) sawFtyp = true;
      if (!nested && type === 'moov') {
        sawMoov = true;
        await scan(offset + headerSize, offset + size, true);
      } else if (nested && type === 'mvhd') {
        const version = header[headerSize];
        const at = headerSize + (version === 1 ? 20 : 12);
        const needed = at + (version === 1 ? 12 : 8);
        if (version > 1 || Math.min(header.length, size) < needed) break;
        const scale = header.readUInt32BE(at);
        const ticks =
          version === 1 ? Number(header.readBigUInt64BE(at + 4)) : header.readUInt32BE(at + 4);
        if (scale > 0 && ticks > 0 && (version === 1 ? Number.isSafeInteger(ticks) : ticks < 0xffffffff))
          result = ticks / scale;
        break;
      }
      offset += size;
    }
  }
  await scan(0, file.size, false);
  if (!sawFtyp || !sawMoov)
    throw new IngestError('Không đọc được cấu trúc MP4. Hãy xuất lại video ở định dạng MP4.');
  return result;
}

async function readSlides(file: File, warnings: string[]): Promise<Slide[]> {
  if (file.size > pdfLimit) throw new IngestError('Slide PDF tối đa 12 MB.', 413);
  if (!(await file.slice(0, 1024).text()).includes('%PDF-'))
    throw new IngestError('Slide cần là tệp PDF.');
  const { getDocumentProxy, extractText } = await import('unpdf');
  try {
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), {
      maxImageSize: 16_777_216,
    });
    try {
      if (pdf.numPages > 120) throw new IngestError('Tối đa 120 trang slide cho mỗi bài.', 413);
      const { text } = await extractText(pdf, { mergePages: false });
      const slides = text.map((content, index) => ({
        page: index + 1,
        at: null,
        text: content.replace(/\s+/g, ' ').trim(),
      }));
      if (
        slides.some((slide) => slide.text.length > 12_000) ||
        slides.reduce((sum, slide) => sum + slide.text.length, 0) > transcriptLimit
      ) {
        throw new IngestError('Slide chứa quá nhiều chữ. Hãy tách thành PDF nhỏ hơn.', 413);
      }
      const emptyPages = slides.filter((slide) => !slide.text).map((slide) => slide.page);
      if (emptyPages.length)
        warnings.push(
          `PDF không có văn bản đọc được ở trang ${emptyPages.join(', ')}. Những trang này sẽ không dùng để tạo phản hồi.`,
        );
      if (slides.some((slide) => slide.text))
        warnings.push('Gắn mốc đã giảng cho từng trang slide muốn sử dụng cùng Fein.');
      return slides.filter((slide) => slide.text);
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof IngestError) throw error;
    throw new IngestError('Không đọc được PDF. Hãy dùng bản có thể chọn văn bản và đã mở khóa.');
  }
}

type GroqOutput = {
  text?: string;
  duration?: number;
  segments?: Array<Segment & { no_speech_prob?: number; avg_logprob?: number }>;
};
export async function transcribe(
  file: Blob,
  name: string,
  timed: boolean,
  terms = '',
): Promise<GroqOutput> {
  if (!process.env.GROQ_API_KEY)
    throw new IngestError('Máy chủ chưa cấu hình nhận giọng nói. Bạn có thể dùng Chat.', 503);
  if (file.size > providerLimit)
    throw new IngestError('Âm thanh vượt giới hạn chuyển lời. Hãy dùng bản lời giảng có mốc.', 413);
  const form = new FormData();
  form.set('file', file, name);
  form.set('language', 'vi');
  form.set('model', 'whisper-large-v3-turbo');
  form.set('response_format', timed ? 'verbose_json' : 'json');
  if (timed) form.set('timestamp_granularities[]', 'segment');
  if (terms.trim()) form.set('prompt', terms.trim().slice(0, 200));
  try {
    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(timed ? 90_000 : 12_000),
      cache: 'no-store',
    });
    if (!response.ok)
      throw new IngestError(
        'Dịch vụ nhận giọng nói chưa xử lý được âm thanh. Hãy thử lại.',
        response.status === 429 ? 429 : 502,
      );
    return await response.json();
  } catch (error) {
    if (error instanceof IngestError) throw error;
    throw new IngestError('Dịch vụ nhận giọng nói chưa phản hồi. Hãy thử lại.', 503);
  }
}

async function mp4Transcript(file: File, filePath: string) {
  if (!process.env.GROQ_API_KEY) return localTranscription({ file: filePath });
  let audio: Blob = file;
  let name = 'lecture.mp4';
  if (file.size > providerLimit) {
    const folder = await mkdtemp(path.join(tmpdir(), 'roleflip-lecture-'));
    const output = path.join(folder, 'lecture.mp3');
    try {
      await promisify(execFile)(
        process.env.FFMPEG_PATH || 'ffmpeg',
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-f',
          'mov',
          '-i',
          filePath,
          '-map',
          '0:a:0',
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-b:a',
          '40k',
          output,
        ],
        { timeout: 120_000, windowsHide: true, maxBuffer: 32_768 },
      );
      const { size } = await stat(output);
      if (size > providerLimit)
        throw new IngestError(
          'Âm thanh của bài giảng quá dài. Hãy chia video thành các bài nhỏ hoặc dán lời giảng có mốc.',
        );
      audio = new Blob([new Uint8Array(await readFile(output))], { type: 'audio/mpeg' });
      name = 'lecture.mp3';
    } catch (error) {
      if (error instanceof IngestError) throw error;
      throw new IngestError(
        'Không tách được âm thanh. Kiểm tra video có tiếng và FFmpeg đã cài, hoặc dán lời giảng có mốc.',
      );
    } finally {
      await rm(output, { force: true });
      await rmdir(folder);
    }
  }
  const result = await transcribe(audio, name, true);
  const segments = (result.segments || [])
    .filter(
      (s) =>
        Number.isFinite(s.start) &&
        s.start >= 0 &&
        Number.isFinite(s.end) &&
        s.end > s.start &&
        typeof s.text === 'string' &&
        s.text.trim(),
    )
    .filter((s) => !((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -1))
    .map((s) => ({ start: s.start, end: s.end, text: s.text.trim() }));
  return {
    segments,
    duration: Number.isFinite(result.duration) && result.duration! > 0 ? result.duration! : null,
  };
}

async function youtubeTranscript(id: string, warnings: string[]) {
  const { fetchTranscript, YoutubeTranscriptNotAvailableLanguageError } =
    await import('youtube-transcript-plus');
  const signal = AbortSignal.timeout(16_000);
  const config = { videoDetails: true as const, retries: 0, signal };
  try {
    const preferred = await fetchTranscript(id, { ...config, lang: 'vi' }).catch((error) => {
      if (!(error instanceof YoutubeTranscriptNotAvailableLanguageError)) throw error;
      return fetchTranscript(id, config);
    });
    const segments = preferred.segments
      .map((s) => ({ start: s.offset, end: s.offset + s.duration, text: captionText(s.text) }))
      .filter(
        (s) =>
          s.text &&
          Number.isFinite(s.start) &&
          s.start >= 0 &&
          Number.isFinite(s.end) &&
          s.end > s.start,
      );
    const language = preferred.segments[0]?.lang;
    if (language && !language.startsWith('vi'))
      warnings.push(`Video dùng phụ đề ${language}. Hãy duyệt lời giảng trước khi xuất bản.`);
    return { segments, duration: Number(preferred.videoDetails.lengthSeconds) || null };
  } catch {
    throw new IngestError(
      'Chưa lấy được phụ đề YouTube. Hãy dán lời giảng có mốc hoặc tệp SRT/VTT vào ô lời giảng rồi thử lại.',
      422,
    );
  }
}

export async function ingestLesson(form: FormData) {
  const youtube = String(form.get('youtube') || '').trim();
  const upload = form.get('video');
  const file = upload instanceof File && upload.size ? upload : null;
  if (Boolean(youtube) === Boolean(file))
    throw new IngestError('Chọn một video MP4 hoặc một liên kết YouTube.');
  if (file && file.size > videoLimit)
    throw new IngestError(`Video MP4 tối đa ${videoLimitMb} MB. Với video dài hơn, hãy dùng liên kết YouTube.`, 413);
  const rawDuration = String(form.get('duration') || '').trim();
  let duration = rawDuration ? Number(rawDuration) : null;
  if (duration !== null && (!Number.isFinite(duration) || duration <= 0))
    throw new IngestError('Thời lượng video cần tính theo giây và lớn hơn 0.');
  const manual = String(form.get('transcript') || '').trim();
  const forceAi = String(form.get('forceAiTranscript') || '') === '1';
  const rawEngine = String(form.get('transcribeEngine') || 'auto');
  const transcribeEngine: TranscribeEngine =
    rawEngine === 'gemini-3.5-flash-lite' || rawEngine === 'gemini-3.5-transcribe' || rawEngine === 'chirp'
      ? rawEngine
      : 'auto';
  const warnings: string[] = [];
  const slidesFile = form.get('slides');
  const slides =
    slidesFile instanceof File && slidesFile.size ? await readSlides(slidesFile, warnings) : [];
  let segments: Segment[] = [];
  let video: VideoSource;
  let stored: string | null = null;
  try {
    if (file) {
      duration = (await mp4Duration(file)) ?? duration;
      const fileHash = !manual && (file.size === 987640 || file.size === 18267449)
        ? createHash('sha256').update(new Uint8Array(await file.arrayBuffer())).digest('hex')
        : '';
      const bundledStats = !forceAi && fileHash === '36d459b4133fd038ad1c9b3018b468e1d09a1ec6cf4397e5c4893e38489f07e3';
      const bundledLatex = !forceAi && fileHash === 'b07de83e7f8d5825674882475c6cb0b66bfb78f3715bd36e800a24a82ab4ea07';
      const bundled = bundledStats || bundledLatex;
      if (bundledStats) {
        segments = structuredClone(demo.segments);
        duration = demo.duration;
        warnings.push('Video mẫu RoleFlip có sẵn phụ đề tiếng Việt đã duyệt.');
      } else if (bundledLatex) {
        segments = structuredClone(latexDemo.segments);
        duration = latexDemo.duration;
        warnings.push('Video Chinh phục LaTeX (hocbk.daotao.ai) có sẵn phụ đề tiếng Việt đã duyệt.');
      }
      const aiConfigured = googleLectureConfigured() || geminiLectureConfigured();
      if (!manual && !bundled && !aiConfigured && !process.env.GROQ_API_KEY && !(await localSpeechAvailable()))
        throw new IngestError(
          'Chưa cấu hình phiên âm bài giảng. Hãy nhập lời giảng có mốc hoặc phụ đề SRT/VTT để tiếp tục.',
          422,
        );
      const name = randomUUID() + '.mp4';
      if (manual) segments = parseTranscript(manual, duration);
      await mkdir(mediaDirectory(), { recursive: true });
      const target = path.join(mediaDirectory(), name);
      const handle = await open(target, 'wx');
      stored = target;
      await file
        .stream()
        .pipeTo(Writable.toWeb(handle.createWriteStream()) as WritableStream<Uint8Array>);
      video = { kind: 'mp4', src: '/api/media/' + name };
      if (!manual && !bundled) {
        try {
          if (aiConfigured) {
            const result = await aiLectureTranscript(stored, file.size, duration, transcribeEngine).catch((e) => {
              throw new IngestError(
                e instanceof Error && !['AbortError', 'TimeoutError', 'TypeError'].includes(e.name)
                  ? e.message
                  : 'Dịch vụ phiên âm Google/Gemini đang gián đoạn.',
                502,
              );
            });
            segments = result.segments;
            duration ??= result.duration;
            warnings.push(
              `Lời giảng do ${result.label} nhận dạng tự động. Hãy kiểm tra và chỉnh sửa các thuật ngữ, mốc thời gian nếu cần.`,
            );
          } else {
            const result = await mp4Transcript(file, stored);
            segments = result.segments;
            duration ??= result.duration;
            warnings.push(
              `Lời giảng do ${process.env.GROQ_API_KEY ? 'Whisper qua Groq' : 'Whisper cục bộ'} nhận dạng tự động. Hãy kiểm tra các thuật ngữ và mốc thời gian.`,
            );
          }
        } catch (error) {
          if (error instanceof IngestError || error instanceof LocalSpeechError)
            throw new IngestError(
              error.message + ' Bạn có thể dán lời giảng có mốc để tiếp tục.',
              error.status,
            );
          throw error;
        }
      }
    } else {
      const id = youtubeId(youtube);
      video = { kind: 'youtube', src: id };
      if (manual) segments = parseTranscript(manual, duration);
      else {
        const result = await youtubeTranscript(id, warnings);
        segments = result.segments;
        duration = result.duration ?? duration;
      }
    }
    if (!segments.length)
      throw new IngestError(
        'Không tìm thấy đoạn nói có mốc. Hãy dán lời giảng trước khi tiếp tục.',
        422,
      );
    if (file && stored && getR2Config()) {
      // The server's own disk is emptied at every restart, so a video that stays there is lost.
      await r2PutObject('media/' + path.basename(stored), Buffer.from(await file.arrayBuffer()), 'video/mp4').catch(() => {
        throw new IngestError('Chưa lưu được video lên kho lưu trữ. Hãy thử lại sau ít phút.', 502);
      });
    }
    return { video, segments, slides, duration, warnings };
  } catch (error) {
    if (stored) await rm(stored, { force: true });
    throw error;
  }
}
