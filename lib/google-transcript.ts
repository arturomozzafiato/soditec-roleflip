import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import type { Segment } from './types';

const run = promisify(execFile);
const rate = 16_000;
const pieceSeconds = 240;

export type TranscribeEngine =
  | 'auto'
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.5-transcribe'
  | 'chirp';

export function googleLectureConfigured() {
  return Boolean(process.env.ROLEFLIP_TRANSCRIBE_PROJECT && process.env.ROLEFLIP_TRANSCRIBE_TOKEN);
}

export function geminiLectureConfigured() {
  return process.env.ROLEFLIP_AUDIENCE === 'adults' && Boolean(process.env.GEMINI_API_KEY);
}

function seconds(offset: unknown) {
  if (typeof offset === 'string' && /^\d+(?:\.\d+)?s$/.test(offset))
    return Number(offset.slice(0, -1));
  return typeof offset === 'number' && Number.isFinite(offset) ? offset : NaN;
}

export function timedPhrases(
  words: { word?: string; startOffset?: string; endOffset?: string }[],
  base: number,
  duration: number,
): Segment[] {
  const result: Segment[] = [];
  let cue: Segment | undefined;
  let previousStart = -1;
  for (const item of words) {
    const start = seconds(item.startOffset ?? '0s'),
      end = seconds(item.endOffset);
    const word = item.word?.trim();
    if (
      !word ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < previousStart ||
      start < 0 ||
      end <= start ||
      end > duration + 0.1
    )
      throw new Error('Mốc thời gian phiên âm không hợp lệ.');
    previousStart = start;
    if (!cue || start + base - cue.end > 0.8 || end + base - cue.start > 10 || /[.!?…]$/.test(cue.text)) {
      cue = { start: base + start, end: base + Math.min(end, duration), text: word };
      result.push(cue);
    } else {
      cue.text += (/^[,.;:!?]/.test(word) ? '' : ' ') + word;
      cue.end = Math.max(cue.end, base + Math.min(end, duration));
    }
  }
  return result;
}

function wave(pcm: Buffer) {
  const head = Buffer.alloc(44);
  head.write('RIFF');
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]).toString('base64');
}

// Synchronous Vertex Gemini 3.5 Transcribe with word timestamps. Only a teacher's uploaded audio is sent.
export async function googleLectureTranscript(file: string, mediaDuration: number | null) {
  const project = process.env.ROLEFLIP_TRANSCRIBE_PROJECT || '';
  const region = process.env.ROLEFLIP_TRANSCRIBE_REGION || 'global';
  if (!/^[a-z\d][a-z\d-]{1,60}$/.test(project) || !/^[a-z][a-z\d-]{1,34}$/.test(region))
    throw new Error('Hãy kiểm tra project và vùng của Gemini Transcribe.');
  const host = region === 'global' ? 'aiplatform.googleapis.com' : region + '-aiplatform.googleapis.com';
  const url =
    'https://' +
    host +
    '/v1beta1/projects/' +
    project +
    '/locations/' +
    region +
    '/publishers/google/models/gemini-3.5-transcribe:generateContent';
  const segments: Segment[] = [];
  const limit = 8 * 3600;
  if (mediaDuration !== null && mediaDuration > limit) throw new Error('Mỗi video tối đa 8 giờ.');
  let processed = 0;
  for (let start = 0; start < (mediaDuration ?? limit); start += pieceSeconds) {
    let pcm: Buffer;
    try {
      const result = await run(
        process.env.FFMPEG_PATH || 'ffmpeg',
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-ss',
          String(start),
          '-f',
          'mov',
          '-i',
          file,
          '-t',
          String(pieceSeconds),
          '-map',
          '0:a:0',
          '-vn',
          '-ac',
          '1',
          '-ar',
          String(rate),
          '-f',
          's16le',
          'pipe:1',
        ],
        {
          encoding: 'buffer',
          maxBuffer: rate * 2 * (pieceSeconds + 1),
          timeout: 90_000,
          windowsHide: true,
        },
      );
      pcm = result.stdout;
    } catch {
      throw new Error('Không tách được tiếng. Kiểm tra FFmpeg và rãnh âm thanh của video.');
    }
    if (!pcm.length) break;
    const duration = pcm.length / (rate * 2);
    processed = start + duration;
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.ROLEFLIP_TRANSCRIBE_TOKEN,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: wave(pcm) } }] }],
        generationConfig: {
          audioTranscriptionConfig: { mode: 'VERBATIM', languageCodes: ['vi-VN'], wordTimestamp: true },
        },
      }),
    });
    if (!response.ok)
      throw new Error('Gemini Transcribe chưa xử lý được âm thanh (HTTP ' + response.status + ').');
    const data = await response.json();
    const candidate = data.candidates?.[0];
    if (candidate?.finishReason !== 'STOP' || !Array.isArray(candidate.content?.parts))
      throw new Error('Gemini Transcribe chưa trả đủ kết quả.');
    for (const part of candidate.content.parts) {
      if (part.audioTranscription?.text && !Array.isArray(part.audioTranscription.words))
        throw new Error('Gemini Transcribe trả lời giảng thiếu mốc từng từ.');
      if (Array.isArray(part.audioTranscription?.words))
        segments.push(...timedPhrases(part.audioTranscription.words, start, duration));
    }
    if (duration < pieceSeconds) break;
  }
  return { segments, duration: mediaDuration ?? processed };
}

async function chirpLectureTranscript(file: string, mediaDuration: number | null) {
  const project = process.env.ROLEFLIP_TRANSCRIBE_PROJECT || '';
  const region = process.env.ROLEFLIP_TRANSCRIBE_REGION || 'us-central1';
  if (!/^[a-z\d][a-z\d-]{1,60}$/.test(project) || !/^[a-z][a-z\d-]{1,34}$/.test(region))
    throw new Error('Hãy kiểm tra project và vùng của Google Chirp.');
  const host = region === 'global' ? 'speech.googleapis.com' : region + '-speech.googleapis.com';
  const url = `https://${host}/v2/projects/${project}/locations/${region}/recognizers/_:recognize`;
  const segments: Segment[] = [];
  const limit = 8 * 3600;
  let processed = 0;
  for (let start = 0; start < (mediaDuration ?? limit); start += 55) {
    let pcm: Buffer;
    try {
      const result = await run(
        process.env.FFMPEG_PATH || 'ffmpeg',
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(start),
          '-f',
          'mov',
          '-i',
          file,
          '-t',
          '55',
          '-map',
          '0:a:0',
          '-vn',
          '-ac',
          '1',
          '-ar',
          String(rate),
          '-f',
          's16le',
          'pipe:1',
        ],
        { encoding: 'buffer', maxBuffer: rate * 2 * 60, timeout: 60_000, windowsHide: true },
      );
      pcm = result.stdout;
    } catch {
      throw new Error('Chirp cần FFmpeg để tách rãnh âm thanh.');
    }
    if (!pcm.length) break;
    const duration = pcm.length / (rate * 2);
    processed = start + duration;
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.ROLEFLIP_TRANSCRIBE_TOKEN,
      },
      body: JSON.stringify({
        config: {
          autoDecodingConfig: {},
          languageCodes: ['vi-VN'],
          model: 'chirp_2',
          features: { enableWordTimeOffsets: true, enableAutomaticPunctuation: true },
        },
        content: wave(pcm),
      }),
    });
    if (!response.ok) throw new Error('Google Chirp chưa xử lý được âm thanh (HTTP ' + response.status + ').');
    const data = await response.json();
    const words = (data.results || []).flatMap(
      (r: { alternatives?: { words?: { word?: string; startOffset?: string; endOffset?: string }[] }[] }) =>
        r.alternatives?.[0]?.words || [],
    );
    if (words.length) segments.push(...timedPhrases(words, start, duration));
    if (duration < 55) break;
  }
  return { segments, duration: mediaDuration ?? processed };
}

function normalizeAiSegments(raw: unknown, mediaDuration: number | null): Segment[] {
  if (!Array.isArray(raw)) return [];
  const cap = mediaDuration && mediaDuration > 0 ? mediaDuration : 28_800;
  const cleaned: Segment[] = [];
  let cursor = 0;
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.replace(/\s+/g, ' ').trim() : '';
    let start = Number(r.start);
    let end = Number(r.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    start = Math.max(cursor, Math.min(cap - 0.5, start));
    end = Math.max(start + 0.4, Math.min(cap, end));
    if (end <= start) continue;
    cleaned.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), text });
    cursor = start;
  }
  return cleaned;
}

function parseTimestampedText(text: string, mediaDuration: number | null): Segment[] {
  const cap = mediaDuration && mediaDuration > 0 ? mediaDuration : 28_800;
  const rows: Segment[] = [];
  const linePattern = /\[?(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\s*[-–—>]+\s*(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,]\d+)?\]?\s*:?\s*(.+)/;
  const toSec = (h: string | undefined, m: string, s: string) =>
    (h ? Number(h) * 3600 : 0) + Number(m) * 60 + Number(s);
  let cursor = 0;
  for (const line of text.split(/\r?\n/)) {
    const match = linePattern.exec(line.trim());
    if (!match) continue;
    let start = toSec(match[1], match[2], match[3]);
    let end = toSec(match[4], match[5], match[6]);
    const body = match[7].trim();
    if (!body) continue;
    start = Math.max(cursor, Math.min(cap - 0.5, start));
    end = Math.max(start + 0.5, Math.min(cap, end));
    rows.push({ start, end, text: body });
    cursor = start;
  }
  return rows;
}

async function uploadGeminiFile(filePath: string, key: string) {
  const bytes = await readFile(filePath);
  const startRes = await fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': 'video/mp4',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'roleflip-lecture.mp4' } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!startRes.ok) throw new Error('Không khởi tạo được tải video lên Gemini Files.');
  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('Thiếu đường dẫn tải lên Gemini Files.');
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(120_000),
  });
  if (!uploadRes.ok) throw new Error('Không tải được video lên Gemini Files.');
  const uploaded = await uploadRes.json();
  const name = uploaded.file?.name as string | undefined;
  const uri = uploaded.file?.uri as string | undefined;
  if (!name || !uri) throw new Error('Gemini Files không trả về mã tệp.');
  for (let i = 0; i < 20; i++) {
    const check = await fetch(`https://generativelanguage.googleapis.com/v1beta/${name}`, {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(15_000),
    });
    const info = await check.json().catch(() => ({}));
    if (info.state === 'ACTIVE') return { name, uri };
    if (info.state === 'FAILED') throw new Error('Gemini Files xử lý video thất bại.');
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('Gemini Files xử lý video quá lâu.');
}

async function geminiMediaTranscript(
  filePath: string,
  fileSize: number,
  mediaDuration: number | null,
  model: 'gemini-3.5-flash-lite' | 'gemini-3.5-transcribe',
): Promise<{ segments: Segment[]; duration: number | null; label: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key || process.env.ROLEFLIP_AUDIENCE !== 'adults')
    throw new Error('Chưa cấu hình GEMINI_API_KEY cho phiên âm AI.');
  let remoteName: string | undefined;
  try {
    const mediaPart =
      fileSize <= 18 * 1024 * 1024
        ? { inlineData: { mimeType: 'video/mp4', data: (await readFile(filePath)).toString('base64') } }
        : await (async () => {
            const f = await uploadGeminiFile(filePath, key);
            remoteName = f.name;
            return { fileData: { mimeType: 'video/mp4', fileUri: f.uri } };
          })();

    if (model === 'gemini-3.5-transcribe') {
      const response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe:generateContent',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  mediaPart,
                  {
                    text: 'Hãy phiên âm chính xác bài giảng tiếng Việt theo từng câu với định dạng mỗi dòng: [mm:ss - mm:ss] lời giảng.',
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(120_000),
        },
      );
      if (response.ok) {
        const result = await response.json();
        const text = (result?.candidates?.[0]?.content?.parts || [])
          .filter((p: { thought?: boolean }) => !p.thought)
          .map((p: { text?: string }) => p.text || '')
          .join('\n');
        const parsed = parseTimestampedText(text, mediaDuration);
        if (parsed.length) {
          return {
            segments: parsed,
            duration: mediaDuration ?? parsed.at(-1)?.end ?? null,
            label: 'Gemini 3.5 Transcribe',
          };
        }
      }
      // Fallback seamlessly to Gemini 3.5 Flash-Lite structured timestamped transcription
    }

    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                mediaPart,
                {
                  text: `Phiên âm chính xác toàn bộ lời giảng tiếng Việt trong video thành các câu/ý hoàn chỉnh kèm mốc thời gian start, end (tính bằng giây${mediaDuration ? `, tối đa ${mediaDuration}` : ''}).`,
                },
              ],
            },
          ],
          generationConfig: {
            thinkingConfig: { thinkingBudget: 512 },
            responseMimeType: 'application/json',
            responseJsonSchema: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  start: { type: 'number' },
                  end: { type: 'number' },
                  text: { type: 'string' },
                },
                required: ['start', 'end', 'text'],
              },
            },
          },
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!res.ok) throw new Error(`Gemini 3.5 Flash-Lite chưa phiên âm được video (HTTP ${res.status}).`);
    const payload = await res.json();
    const finish = payload?.candidates?.[0]?.finishReason;
    if (finish && finish !== 'STOP') throw new Error('Gemini dừng giữa chừng nên bản chép lời chưa đủ. Hãy thử video ngắn hơn.');
    const text = (payload?.candidates?.[0]?.content?.parts || [])
      .filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text || '')
      .join('');
    const segments = normalizeAiSegments(JSON.parse(text || '[]'), mediaDuration);
    if (!segments.length) throw new Error('Gemini 3.5 Flash-Lite chưa nhận dạng được lời giảng.');
    return {
      segments,
      duration: mediaDuration ?? segments.at(-1)?.end ?? null,
      label: model === 'gemini-3.5-transcribe' ? 'Gemini 3.5 Transcribe (qua Flash-Lite)' : 'Gemini 3.5 Flash-Lite',
    };
  } finally {
    if (remoteName) {
      await fetch(`https://generativelanguage.googleapis.com/v1beta/${remoteName}`, {
        method: 'DELETE',
        headers: { 'x-goog-api-key': key },
      }).catch(() => {});
    }
  }
}

export async function aiLectureTranscript(
  filePath: string,
  fileSize: number,
  mediaDuration: number | null,
  engine: TranscribeEngine = 'auto',
): Promise<{ segments: Segment[]; duration: number | null; label: string }> {
  if (engine === 'chirp') {
    if (googleLectureConfigured()) {
      try {
        const res = await chirpLectureTranscript(filePath, mediaDuration);
        if (res.segments.length) return { ...res, label: 'Google Cloud Chirp' };
      } catch {
        if (!geminiLectureConfigured()) throw new Error('Google Cloud Chirp chưa sẵn sàng (thiếu FFmpeg hoặc cấu hình Cloud).');
      }
    }
    if (geminiLectureConfigured()) {
      const res = await geminiMediaTranscript(filePath, fileSize, mediaDuration, 'gemini-3.5-flash-lite');
      return { ...res, label: 'Gemini 3.5 Flash-Lite (dự phòng cho Chirp)' };
    }
  }
  if ((engine === 'gemini-3.5-transcribe' || engine === 'auto') && googleLectureConfigured()) {
    const res = await googleLectureTranscript(filePath, mediaDuration);
    return { ...res, label: 'Gemini 3.5 Transcribe (Vertex)' };
  }
  if (geminiLectureConfigured()) {
    const preferred = engine === 'gemini-3.5-transcribe' ? 'gemini-3.5-transcribe' : 'gemini-3.5-flash-lite';
    return geminiMediaTranscript(filePath, fileSize, mediaDuration, preferred);
  }
  throw new Error('Chưa cấu hình dịch vụ AI phiên âm Google/Gemini.');
}

export class SpeechProviderError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export async function geminiSpeechTranscript(
  audio: Blob,
  mimeType: string,
  terms = '',
): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key || process.env.ROLEFLIP_AUDIENCE !== 'adults') {
    throw new SpeechProviderError('Máy chủ chưa cấu hình nhận giọng nói. Bạn có thể dùng Chat.', 503);
  }
  if (!audio.size || audio.size > 18 * 1024 * 1024) {
    throw new SpeechProviderError('Bản ghi âm không hợp lệ hoặc vượt quá giới hạn xử lý.', 413);
  }
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
  const base64 = Buffer.from(await audio.arrayBuffer()).toString('base64');
  const context = terms.trim().slice(0, 200);
  const prompt =
    'Chép lại chính xác lời nói tiếng Việt trong đoạn ghi âm này. Giữ nguyên số liệu và thuật ngữ tiếng Anh nếu có; nếu không nghe thấy lời nói thì trả về chuỗi rỗng.' +
    (context ? ` Thuật ngữ ngữ cảnh: ${context}` : '');
  let response: Response;
  try {
    response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ inlineData: { mimeType: cleanMime, data: base64 } }, { text: prompt }],
            },
          ],
          generationConfig: {
            thinkingConfig: { thinkingBudget: 0 },
            responseMimeType: 'application/json',
            responseJsonSchema: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
            },
          },
        }),
        signal: AbortSignal.timeout(15_000),
        cache: 'no-store',
        redirect: 'error',
      },
    );
  } catch {
    throw new SpeechProviderError('Dịch vụ nhận giọng nói chưa phản hồi. Hãy thử lại.', 503);
  }
  if (!response.ok) {
    throw new SpeechProviderError(
      'Dịch vụ nhận giọng nói chưa xử lý được âm thanh. Hãy thử lại.',
      response.status === 429 ? 429 : 502,
    );
  }
  const payload = await response.json().catch(() => null);
  const raw = (payload?.candidates?.[0]?.content?.parts || [])
    .filter((p: { thought?: boolean }) => !p.thought)
    .map((p: { text?: string }) => p.text || '')
    .join('');
  try {
    const parsed = JSON.parse(raw) as { text?: unknown };
    return typeof parsed?.text === 'string' ? parsed.text.trim() : '';
  } catch {
    return raw.trim();
  }
}
