import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getR2Config, r2DeleteObject, r2GetObjectBuffer, r2PutObject } from './cloud-storage';
import { flushDatabaseCloudSyncNow } from './db-cloud-sync';
import { AppError, db, getDataDirectory } from './store';
import { customVoiceUrl } from './vbee';

export interface TeacherVoiceClip {
  promptId: string;
  text: string;
  durationSec: number;
  r2Key: string;
  audioUrl: string;
  byteLength: number;
  createdAt: string;
}

export interface TeacherVoiceProfile {
  voiceId: string;
  ownerUserId: string;
  displayName: string;
  status: 'draft' | 'ready';
  clipCount: number;
  totalDurationSec: number;
  anchorPromptId: string | null;
  trainedAt: string | null;
  updatedAt: string;
  clips: TeacherVoiceClip[];
}

export interface TeacherVoicePrompt {
  id: string;
  tag: string;
  text: string;
  tip: string;
}

/**
 * 12 Studio-Calibrated Bilingual (Vietnamese – English) Prompts:
 * Covers all 6 Vietnamese tones (ngang, huyền, sắc, hỏi, ngã, nặng), natural Socratic questioning,
 * math/engineering notation, and high-frequency English technical code-switching for stable F5-TTS cloning.
 */
export const TEACHER_QUICK_VOICE_PROMPTS: TeacherVoicePrompt[] = [
  {
    id: 'tv-01',
    tag: 'Mở bài · Song ngữ',
    text: 'Xin chào các em sinh viên, hôm nay chúng ta cùng khám phá trực giác cốt lõi của bài giảng trước khi đi vào phần framework tổng quát.',
    tip: 'Giọng mở đầu tự nhiên, thân thiện, tốc độ giảng bài bình thường.',
  },
  {
    id: 'tv-02',
    tag: '6 Thanh điệu Việt',
    text: 'Khi hiểu rõ bản chất của chuỗi dữ liệu, nỗi băn khoăn về những lỗi nhỏ sẽ dần biến mất và lời giải trở nên cực kỳ rõ ràng.',
    tip: 'Đọc tròn vành rõ chữ các dấu hỏi, ngã, nặng để mô hình giữ thanh điệu ổn định.',
  },
  {
    id: 'tv-03',
    tag: 'Gợi mở Socratic',
    text: 'Bây giờ em hãy dừng lại một chút và thử tự giải thích khái niệm này bằng chính lời văn của em xem sao nhé?',
    tip: 'Lên giọng nhẹ ở cuối câu hỏi để giọng AI biết ngữ điệu hỏi đáp.',
  },
  {
    id: 'tv-04',
    tag: 'Code-switching CS',
    text: 'Trong thuật toán Dynamic Programming, ta chia bài toán lớn thành các subproblem gối nhau và lưu vào cache để tối ưu time complexity.',
    tip: 'Chuyển mạch Việt – Anh mượt mà, không ngắt quãng gượng gạo.',
  },
  {
    id: 'tv-05',
    tag: 'Toán & Đại số',
    text: 'Với mỗi ma trận vuông khả nghịch, giá trị riêng eigenvalue và vector riêng eigenvector cho ta biết hướng biến đổi đặc trưng của không gian.',
    tip: 'Nhấn nhẹ vào các thuật ngữ toán học song ngữ.',
  },
  {
    id: 'tv-06',
    tag: 'AI & Machine Learning',
    text: 'Khi huấn luyện mô hình Machine Learning bằng Gradient Descent, nếu learning rate quá lớn thì hàm loss sẽ dao động và khó hội tụ.',
    tip: 'Giữ trường độ đều giữa tiếng Việt và cụm thuật ngữ AI tiếng Anh.',
  },
  {
    id: 'tv-07',
    tag: 'Hệ thống & Backend',
    text: 'Mỗi khi client gửi request tới API endpoint, server cần xác thực token, truy vấn database và trả về response với độ trễ thấp nhất.',
    tip: 'Đọc rõ phụ âm cuối của các từ tiếng Anh phổ biến trong kỹ thuật phần mềm.',
  },
  {
    id: 'tv-08',
    tag: 'Xác suất & Thống kê',
    text: 'Hãy phân biệt thật kỹ giữa giá trị trung bình mean và số trung vị median, đặc biệt khi tập dữ liệu xuất hiện nhiều điểm ngoại lai outlier.',
    tip: 'Nhấn nhẹ vào cặp từ đối lập để giọng giảng bài có chiều sâu.',
  },
  {
    id: 'tv-09',
    tag: 'Chữa lỗi tinh tế',
    text: 'Hướng suy luận của em đã rất gần với đáp án rồi, nhưng hãy kiểm tra lại điều kiện biên xem trường hợp đặc biệt có còn đúng không nhé.',
    tip: 'Giọng nhẹ nhàng, khích lệ, không khô cứng.',
  },
  {
    id: 'tv-10',
    tag: 'Ví dụ thực tiễn',
    text: 'Giả sử em đang thiết kế một dashboard phân tích hiệu năng theo thời gian thực, đâu sẽ là bottleneck lớn nhất cần ưu tiên xử lý trước?',
    tip: 'Ngữ điệu thảo luận tình huống thực tế trên giảng đường.',
  },
  {
    id: 'tv-11',
    tag: 'Nhấn mạnh công thức',
    text: 'Điểm mấu chốt cần nhớ là tổng xác suất của mọi biến cố sơ cấp luôn bằng một, và hai biến cố độc lập có xác suất giao bằng tích hai xác suất.',
    tip: 'Giữ nhịp chậm rãi, dứt khoát ở phần kết luận lý thuyết.',
  },
  {
    id: 'tv-12',
    tag: 'Khen ngợi & Tổng kết',
    text: 'Rất xuất sắc! Em đã nắm vững toàn bộ ý chính của chương này rồi, bây giờ mình cùng tổng kết nhanh và bước sang phần thực hành nhé.',
    tip: 'Giọng tươi sáng, giàu năng lượng để khép lại bài giảng.',
  },
];

let teacherVoiceTablesDb: ReturnType<typeof db> | undefined;

function tvDb() {
  const d = db();
  if (teacherVoiceTablesDb === d) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS teacher_voices (
      voice_id TEXT PRIMARY KEY,
      owner_user_id TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      anchor_prompt_id TEXT,
      trained_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS teacher_voice_clips (
      voice_id TEXT NOT NULL,
      prompt_id TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (voice_id, prompt_id)
    );
  `);
  teacherVoiceTablesDb = d;
  return d;
}

export function teacherVoiceIdForUser(userId: string): string {
  const clean = userId.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'lecturer';
  return `tv_${clean}`;
}

function localClipsDir(voiceId: string): string {
  return path.join(getDataDirectory(), 'teacher-voices', voiceId);
}

function parsePcm16Wav(buf: Buffer): { sampleRate: number; pcm: Buffer } | null {
  if (buf.byteLength < 44) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF') return null;
  if (buf.subarray(8, 12).toString('ascii') !== 'WAVE') return null;
  const sampleRate = buf.readUInt32LE(24);
  const channels = buf.readUInt16LE(22);
  const bitsPerSample = buf.readUInt16LE(34);
  if (channels !== 1 || bitsPerSample !== 16 || sampleRate < 8000 || sampleRate > 96000) {
    return null;
  }
  let offset = 12;
  while (offset + 8 <= buf.byteLength) {
    const id = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') {
      const end = Math.min(buf.byteLength, offset + 8 + size);
      return { sampleRate, pcm: buf.subarray(offset + 8, end) };
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

interface PcmAcousticMetrics {
  rmsDb: number;
  peakDb: number;
  clipped: boolean;
  durationSec: number;
}

function pcm16ToFloat32(pcm: Buffer): Float32Array {
  const n = Math.floor(pcm.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = pcm.readInt16LE(i * 2) / 32768.0;
  }
  return out;
}

function float32ToPcm16(samples: Float32Array): Buffer {
  const out = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  return out;
}

function analyzePcm16Metrics(pcm: Buffer, sampleRate: number): PcmAcousticMetrics {
  const arr = pcm16ToFloat32(pcm);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > peak) peak = a;
    sumSq += arr[i] * arr[i];
  }
  const rms = arr.length > 0 ? Math.sqrt(sumSq / arr.length) : 0;
  return {
    rmsDb: Number((20 * Math.log10(Math.max(1e-7, rms))).toFixed(2)),
    peakDb: Number((20 * Math.log10(Math.max(1e-7, peak))).toFixed(2)),
    clipped: peak >= 0.985,
    durationSec: Number((arr.length / Math.max(8000, sampleRate)).toFixed(2)),
  };
}

/** 2nd-order Butterworth high-pass biquad at 75Hz to eliminate DC bias & desk rumble. */
function highPass75Hz(samples: Float32Array, sr: number): Float32Array {
  const w0 = (2 * Math.PI * 75) / sr;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / Math.SQRT2;
  const b0 = (1 + cosW0) / 2;
  const b1 = -(1 + cosW0);
  const b2 = (1 + cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;
  const nb0 = b0 / a0, nb1 = b1 / a0, nb2 = b2 / a0, na1 = a1 / a0, na2 = a2 / a0;

  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return out;
}

/** Resamples mono Float32 to Vocos-native 24,000 Hz (with 2-tap anti-aliasing for 48k -> 24k). */
function resampleTo24k(samples: Float32Array, origSr: number): Float32Array {
  const targetSr = 24000;
  if (origSr === targetSr) return samples;
  if (origSr === 48000) {
    const n = Math.floor(samples.length / 2);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = 0.5 * (samples[i * 2] + samples[i * 2 + 1]);
    }
    return out;
  }
  const newLen = Math.max(1, Math.round((samples.length * targetSr) / origSr));
  const out = new Float32Array(newLen);
  const ratio = origSr / targetSr;
  for (let i = 0; i < newLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = samples[Math.min(idx, samples.length - 1)];
    const s1 = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * v6 Studio-Mastered Voice Anchor DSP:
 * 1. Resample to Vocos-native 24,000 Hz
 * 2. 75Hz Butterworth high-pass filter (removes DC offset & desk rumble)
 * 3. Trim dead air preserving 90ms lead-in & 140ms trail-out
 * 4. Normalize active RMS to -20.5 dBFS (0.094) + gentle tanh soft-knee peak limiter (-1.3 dBFS)
 * 5. Apply 12ms cosine fade-in/out to prevent edge clicks
 */
function masterStudioAnchorPcm24k(pcm: Buffer, origSr: number): {
  pcm24k: Buffer;
  durationSec: number;
  rmsDb: number;
  peakDb: number;
} {
  const targetSr = 24000;
  let arr = resampleTo24k(pcm16ToFloat32(pcm), origSr);
  arr = highPass75Hz(arr, targetSr);

  // Dead-air trim preserving 90ms lead-in & 140ms trail-out
  let peakRaw = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > peakRaw) peakRaw = a;
  }
  const thresh = Math.max(0.0025, peakRaw * 0.022);
  let start = 0;
  let end = arr.length - 1;
  while (start < arr.length && Math.abs(arr[start]) <= thresh) start++;
  while (end > start && Math.abs(arr[end]) <= thresh) end--;
  if (end > start + targetSr * 0.4) {
    const sIdx = Math.max(0, start - Math.floor(0.09 * targetSr));
    const eIdx = Math.min(arr.length, end + Math.floor(0.14 * targetSr));
    arr = arr.subarray(sIdx, eIdx).slice();
  }

  // Loudness normalize to -20.5 dBFS RMS (0.094) with tanh soft-knee limiter
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) sumSq += arr[i] * arr[i];
  const rms = Math.sqrt(sumSq / Math.max(1, arr.length));
  if (rms > 1e-6) {
    const gain = Math.min(18.0, 0.094 / rms);
    for (let i = 0; i < arr.length; i++) arr[i] *= gain;
  }
  let postPeak = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > postPeak) postPeak = a;
  }
  if (postPeak > 0.86) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = Math.tanh(arr[i] / 0.82) * 0.82;
    }
  }

  // 12ms cosine edge fades
  const fade = Math.min(Math.floor(0.012 * targetSr), Math.floor(arr.length / 10));
  if (fade > 1) {
    for (let i = 0; i < fade; i++) {
      const w = 0.5 * (1 - Math.cos((Math.PI * i) / fade));
      arr[i] *= w;
      arr[arr.length - 1 - i] *= w;
    }
  }

  let finalSq = 0;
  let finalPeak = 0;
  for (let i = 0; i < arr.length; i++) {
    const a = Math.abs(arr[i]);
    if (a > finalPeak) finalPeak = a;
    finalSq += arr[i] * arr[i];
  }
  const finalRms = Math.sqrt(finalSq / Math.max(1, arr.length));
  return {
    pcm24k: float32ToPcm16(arr),
    durationSec: Number((arr.length / targetSr).toFixed(2)),
    rmsDb: Number((20 * Math.log10(Math.max(1e-7, finalRms))).toFixed(2)),
    peakDb: Number((20 * Math.log10(Math.max(1e-7, finalPeak))).toFixed(2)),
  };
}

function buildMonoPcm16Wav(pcmChunks: Buffer[], sampleRate: number): Buffer {
  const pauseBytes = Math.floor(sampleRate * 0.14) * 2;
  const pauseBuf = Buffer.alloc(pauseBytes);
  const parts: Buffer[] = [];
  pcmChunks.forEach((chunk, idx) => {
    parts.push(chunk);
    if (idx < pcmChunks.length - 1) parts.push(pauseBuf);
  });
  const data = Buffer.concat(parts);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.byteLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.byteLength, 40);
  return Buffer.concat([header, data]);
}

export function getTeacherVoiceProfile(
  ownerUserId: string,
  fallbackDisplayName = 'Giọng Giảng viên',
): TeacherVoiceProfile {
  const d = tvDb();
  const voiceId = teacherVoiceIdForUser(ownerUserId);
  const row = d
    .prepare(
      'SELECT voice_id, owner_user_id, display_name, status, anchor_prompt_id, trained_at, updated_at FROM teacher_voices WHERE owner_user_id = ?',
    )
    .get(ownerUserId) as
    | {
        voice_id: string;
        owner_user_id: string;
        display_name: string;
        status: 'draft' | 'ready';
        anchor_prompt_id: string | null;
        trained_at: string | null;
        updated_at: string;
      }
    | undefined;

  const targetVoiceId = row?.voice_id || voiceId;
  const clipRows = d
    .prepare('SELECT data FROM teacher_voice_clips WHERE voice_id = ? ORDER BY updated_at DESC')
    .all(targetVoiceId) as Array<{ data: string }>;
  const clips = clipRows.map((r) => JSON.parse(String(r.data)) as TeacherVoiceClip);
  const totalDurationSec = Number(
    clips.reduce((sum, c) => sum + (Number.isFinite(c.durationSec) ? c.durationSec : 0), 0).toFixed(1),
  );

  return {
    voiceId: targetVoiceId,
    ownerUserId,
    displayName: row?.display_name || fallbackDisplayName,
    status: row?.status === 'ready' ? 'ready' : 'draft',
    clipCount: clips.length,
    totalDurationSec,
    anchorPromptId: row?.anchor_prompt_id || null,
    trainedAt: row?.trained_at || null,
    updatedAt: row?.updated_at || new Date().toISOString(),
    clips,
  };
}

export async function saveTeacherVoiceClip(input: {
  ownerUserId: string;
  displayName: string;
  promptId: string;
  text: string;
  durationSec: number;
  wavBuffer: Buffer;
}): Promise<TeacherVoiceProfile> {
  const d = tvDb();
  const voiceId = teacherVoiceIdForUser(input.ownerUserId);
  const cleanPromptId = input.promptId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!cleanPromptId) throw new AppError('Mã câu thu âm không hợp lệ.', 400);
  if (input.wavBuffer.byteLength < 1000) {
    throw new AppError('Bản thu quá ngắn. Hãy đọc trọn câu rồi dừng ghi âm.', 400);
  }

  const now = new Date().toISOString();
  const r2Key = `voice-models/${voiceId}/clips/${cleanPromptId}.wav`;
  // The bucket first: if that fails, the teacher is told and the take already saved stays as it was.
  if (getR2Config()) {
    await r2PutObject(r2Key, input.wavBuffer, 'audio/wav', 'no-store').catch((cause) => {
      console.error('[RoleFlip] teacher voice upload', cause);
      throw new AppError('Chưa lưu được bản thu. Hãy bấm lưu lại sau ít giây.', 502);
    });
  }
  const dir = localClipsDir(voiceId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${cleanPromptId}.wav`), input.wavBuffer);

  // Always through the signed-in route. The version keeps a browser from replaying the take before this one.
  const audioUrl = `/api/teacher/my-voice?clip=${encodeURIComponent(cleanPromptId)}&v=${Date.now()}`;

  const meta: TeacherVoiceClip = {
    promptId: cleanPromptId,
    text: input.text.trim(),
    durationSec: Number(Math.max(0.5, input.durationSec).toFixed(2)),
    r2Key,
    audioUrl,
    byteLength: input.wavBuffer.byteLength,
    createdAt: now,
  };

  d.prepare(
    `INSERT INTO teacher_voices (voice_id, owner_user_id, display_name, status, updated_at)
     VALUES (?, ?, ?, 'draft', ?)
     ON CONFLICT(owner_user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at`,
  ).run(voiceId, input.ownerUserId, input.displayName.trim() || 'Giọng Giảng viên', now);

  d.prepare(
    `INSERT OR REPLACE INTO teacher_voice_clips (voice_id, prompt_id, data, updated_at) VALUES (?, ?, ?, ?)`,
  ).run(voiceId, cleanPromptId, JSON.stringify(meta), now);

  await flushDatabaseCloudSyncNow().catch(() => {});
  return getTeacherVoiceProfile(input.ownerUserId, input.displayName);
}

export async function deleteTeacherVoiceClip(
  ownerUserId: string,
  promptId: string,
): Promise<TeacherVoiceProfile> {
  const d = tvDb();
  const voiceId = teacherVoiceIdForUser(ownerUserId);
  const cleanPromptId = promptId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  d.prepare('DELETE FROM teacher_voice_clips WHERE voice_id = ? AND prompt_id = ?').run(
    voiceId,
    cleanPromptId,
  );
  await rm(path.join(localClipsDir(voiceId), `${cleanPromptId}.wav`), { force: true }).catch(() => {});
  if (cleanPromptId && getR2Config()) {
    await r2DeleteObject(`voice-models/${voiceId}/clips/${cleanPromptId}.wav`).catch((cause) =>
      console.warn('[RoleFlip] teacher voice delete', cause),
    );
  }
  await flushDatabaseCloudSyncNow().catch(() => {});
  return getTeacherVoiceProfile(ownerUserId);
}

export async function readTeacherVoiceClip(
  ownerUserId: string,
  promptId: string,
): Promise<Buffer | null> {
  const voiceId = teacherVoiceIdForUser(ownerUserId);
  const cleanPromptId = promptId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!cleanPromptId) return null;
  const local = path.join(localClipsDir(voiceId), `${cleanPromptId}.wav`);
  try {
    return await readFile(local);
  } catch {
    // The server's disk is empty after a restart. The bucket has every take.
    if (!getR2Config()) return null;
    const remote = await r2GetObjectBuffer(`voice-models/${voiceId}/clips/${cleanPromptId}.wav`, true);
    if (remote) {
      await mkdir(path.dirname(local), { recursive: true })
        .then(() => writeFile(local, remote))
        .catch(() => {});
    }
    return remote;
  }
}

export async function trainAndSaveTeacherVoice(
  ownerUserId: string,
  displayName?: string,
): Promise<TeacherVoiceProfile> {
  const profile = getTeacherVoiceProfile(ownerUserId, displayName);
  if (profile.clips.length < 3) {
    throw new AppError(
      'Hãy thu tối thiểu 3 câu mẫu (khuyến nghị 10–12 câu song ngữ Việt–Anh) để giọng đạt độ ổn định tốt nhất.',
      400,
    );
  }

  const loaded: Array<{
    clip: TeacherVoiceClip;
    raw: Buffer;
    parsed: { sampleRate: number; pcm: Buffer } | null;
    metrics: PcmAcousticMetrics | null;
    score: number;
  }> = [];

  // Prefer crisp 6-tone Vietnamese & natural Socratic prompts over dense English jargon for anchor alignment
  const cleanToneBonuses: Record<string, number> = {
    'tv-02': 2.4,
    'tv-11': 2.0,
    'tv-09': 1.8,
    'tv-12': 1.6,
    'tv-03': 1.4,
    'tv-01': 1.2,
  };

  for (const clip of profile.clips) {
    const raw = await readTeacherVoiceClip(ownerUserId, clip.promptId);
    if (raw && raw.byteLength >= 1000) {
      const parsed = parsePcm16Wav(raw);
      const metrics = parsed ? analyzePcm16Metrics(parsed.pcm, parsed.sampleRate) : null;
      const dur = metrics?.durationSec || clip.durationSec || 5.0;
      const text = clip.text.trim();
      const cps = text.length / Math.max(0.5, dur);

      // Score acoustic quality: high SNR, zero clipping, 5.5-8.5s ideal duration, 11-16 cps natural pace
      let score = cleanToneBonuses[clip.promptId] ?? 0;
      if (metrics) {
        if (metrics.clipped) score -= 8.0;
        score += Math.max(-6, Math.min(6, (metrics.rmsDb + 32) * 0.45));
      }
      score -= Math.abs(dur - 7.0) * 0.75;
      score -= Math.abs(cps - 14.0) * 0.4;
      if (dur < 2.2 || dur > 11.5) score -= 4.0;

      loaded.push({ clip, raw, parsed, metrics, score });
    }
  }

  if (loaded.length === 0) {
    throw new AppError('Không đọc được dữ liệu âm thanh mẫu để huấn luyện. Hãy thu lại mẫu giọng.', 400);
  }

  loaded.sort((a, b) => b.score - a.score);

  // Pick single cleanest 5.5-9.5s take (zero splice artifacts!); only join a 2nd loudness-matched take if < 5.5s
  const selectedForAnchor: typeof loaded = [loaded[0]];
  const firstMastered = loaded[0].parsed
    ? masterStudioAnchorPcm24k(loaded[0].parsed.pcm, loaded[0].parsed.sampleRate)
    : null;
  let accSec = firstMastered?.durationSec || loaded[0].clip.durationSec;

  const masteredChunks: Buffer[] = firstMastered ? [firstMastered.pcm24k] : [];
  if (firstMastered && accSec < 5.5 && loaded.length > 1) {
    for (const candidate of loaded.slice(1)) {
      if (!candidate.parsed) continue;
      const m = masterStudioAnchorPcm24k(candidate.parsed.pcm, candidate.parsed.sampleRate);
      if (accSec + m.durationSec <= 9.8) {
        selectedForAnchor.push(candidate);
        masteredChunks.push(m.pcm24k);
        accSec += m.durationSec;
        if (accSec >= 6.5) break;
      }
    }
  }

  const anchorWav =
    masteredChunks.length > 0 ? buildMonoPcm16Wav(masteredChunks, 24000) : selectedForAnchor[0].raw;
  const anchorText = selectedForAnchor.map((x) => x.clip.text.trim()).join(' ');
  const anchorPromptIds = selectedForAnchor.map((x) => x.clip.promptId).join('+');

  const voiceId = profile.voiceId;
  if (getR2Config()) {
    const manifestJson = JSON.stringify(
      {
        voiceId,
        version: 'v6-teacher-studio-mastered-anchor',
        displayName: (displayName || profile.displayName).trim(),
        clipCount: loaded.length,
        totalDurationSec: profile.totalDurationSec,
        anchorPromptIds,
        anchorDurationSec: Number(accSec.toFixed(2)),
        anchorScore: Number(selectedForAnchor[0].score.toFixed(2)),
        anchorMastering: firstMastered
          ? {
              sampleRate: 24000,
              rmsDb: firstMastered.rmsDb,
              peakDb: firstMastered.peakDb,
              highPassHz: 75,
            }
          : null,
        updatedAt: new Date().toISOString(),
        clips: loaded.map((x) => ({
          promptId: x.clip.promptId,
          text: x.clip.text,
          durationSec: x.clip.durationSec,
          rmsDb: x.metrics?.rmsDb ?? null,
          clipped: x.metrics?.clipped ?? false,
          score: Number(x.score.toFixed(2)),
          r2Key: x.clip.r2Key,
        })),
      },
      null,
      2,
    );
    await Promise.all([
      r2PutObject(
        `voice-models/${voiceId}/ref_anchor.wav`,
        anchorWav,
        'audio/wav',
        'no-cache, no-store, must-revalidate',
      ),
      r2PutObject(
        `voice-models/${voiceId}/ref_anchor.txt`,
        Buffer.from(anchorText, 'utf8'),
        'text/plain; charset=utf-8',
        'no-cache, no-store, must-revalidate',
      ),
      r2PutObject(
        `voice-models/${voiceId}/dataset_manifest.json`,
        Buffer.from(manifestJson, 'utf8'),
        'application/json; charset=utf-8',
        'no-cache, no-store, must-revalidate',
      ),
    ]);
  }

  const customBase = customVoiceUrl();
  if (customBase) {
    const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
    await fetch(`${customBase}/v1/reload?voice_id=${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: AbortSignal.timeout(25_000),
    }).catch(() => {});
  }

  const now = new Date().toISOString();
  const finalName = (displayName || profile.displayName || 'Giọng Giảng viên').trim();
  const d = tvDb();
  d.prepare(
    `INSERT INTO teacher_voices (voice_id, owner_user_id, display_name, status, anchor_prompt_id, trained_at, updated_at)
     VALUES (?, ?, ?, 'ready', ?, ?, ?)
     ON CONFLICT(owner_user_id) DO UPDATE SET
       display_name = excluded.display_name,
       status = 'ready',
       anchor_prompt_id = excluded.anchor_prompt_id,
       trained_at = excluded.trained_at,
       updated_at = excluded.updated_at`,
  ).run(voiceId, ownerUserId, finalName, anchorPromptIds, now, now);

  await flushDatabaseCloudSyncNow().catch(() => {});
  return getTeacherVoiceProfile(ownerUserId, finalName);
}

/**
 * Rehydrates a teacher's trained personal voice from Cloudflare R2 (`dataset_manifest.json`)
 * if SQLite was cold-started or missing the local `teacher_voices` row.
 */
export async function rehydrateTeacherVoiceFromR2IfMissing(
  ownerUserId: string,
  fallbackDisplayName = 'Giọng Giảng viên',
): Promise<TeacherVoiceProfile> {
  const current = getTeacherVoiceProfile(ownerUserId, fallbackDisplayName);
  if (current.status === 'ready' || !getR2Config()) return current;

  const voiceId = current.voiceId;
  try {
    const buf = await r2GetObjectBuffer(`voice-models/${voiceId}/dataset_manifest.json`);
    if (!buf) return current;
    const manifest = JSON.parse(buf.toString('utf8')) as {
      displayName?: string;
      anchorPromptIds?: string;
      updatedAt?: string;
      clips?: Array<{ promptId: string; text: string; durationSec: number; r2Key: string }>;
    };
    const clips = Array.isArray(manifest.clips) ? manifest.clips : [];
    if (clips.length === 0) return current;

    const now = manifest.updatedAt || new Date().toISOString();
    const displayName = (manifest.displayName || fallbackDisplayName).trim();
    const d = tvDb();
    d.prepare(
      `INSERT INTO teacher_voices (voice_id, owner_user_id, display_name, status, anchor_prompt_id, trained_at, updated_at)
       VALUES (?, ?, ?, 'ready', ?, ?, ?)
       ON CONFLICT(owner_user_id) DO UPDATE SET
         display_name = excluded.display_name,
         status = 'ready',
         anchor_prompt_id = excluded.anchor_prompt_id,
         trained_at = excluded.trained_at,
         updated_at = excluded.updated_at`,
    ).run(voiceId, ownerUserId, displayName, manifest.anchorPromptIds || null, now, now);

    const clipStmt = d.prepare(
      `INSERT OR IGNORE INTO teacher_voice_clips (voice_id, prompt_id, data, updated_at) VALUES (?, ?, ?, ?)`,
    );
    for (const c of clips) {
      if (!c.promptId || !c.r2Key) continue;
      const meta: TeacherVoiceClip = {
        promptId: c.promptId,
        text: c.text || '',
        durationSec: Number(c.durationSec) || 4,
        r2Key: c.r2Key,
        audioUrl: `/api/teacher/my-voice?clip=${encodeURIComponent(c.promptId)}`,
        byteLength: 0,
        createdAt: now,
      };
      clipStmt.run(voiceId, c.promptId, JSON.stringify(meta), now);
    }
    await flushDatabaseCloudSyncNow().catch(() => {});
    return getTeacherVoiceProfile(ownerUserId, displayName);
  } catch {
    return current;
  }
}
