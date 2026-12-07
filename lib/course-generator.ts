import { randomUUID } from 'node:crypto';
import { flushDatabaseCloudSyncNow, scheduleDatabaseCloudSync } from './db-cloud-sync';
import { pronunciationForVBeeBatch } from './fein';
import { SEED_COURSES } from './lms-seed';
import { getLMSCourse, saveLMSCourse } from './lms-store';
import type { CourseSection, LMSCourse } from './lms-types';
import { AppError, db, forceSaveLessonAudioRepair, forceUpdateDraftLesson, getLesson, saveLesson } from './store';
import {
  computeTranscriptSignature,
  type Checkpoint,
  type Lesson,
  type Mode,
  type Segment,
  type WhiteboardAction,
  type WhiteboardActionType,
  type WhiteboardBoard,
  type WhiteboardContainerKind,
  type WhiteboardCurveKind,
  type WhiteboardLayout,
  type WhiteboardObjectIcon,
  type WhiteboardScript,
} from './types';
import { createNotification } from './users';
import { customVoiceBilingual, isVbeeCreditsExhausted, vbeeSpeaking, vbeeVoiceCode } from './vbee';
import { prepareQuestionAudio } from './vbee-preview';
import { buildInteractiveWhiteboardLesson } from './whiteboard-video';

export type CourseJobStatus =
  | 'planning'
  | 'plan_review'
  | 'scripting'
  | 'script_review'
  | 'voicing'
  | 'completed'
  | 'failed';

export interface ProposedLecture {
  id: string;
  title: string;
  summary: string;
  keyTopics: string[];
  included: boolean;
}

export interface ProposedChapter {
  id: string;
  title: string;
  lessons: ProposedLecture[];
}

export interface CourseBlueprint {
  title: string;
  code: string;
  shortDescription: string;
  chapters: ProposedChapter[];
}

export interface RawAuthoredCheckpoint {
  afterBoardIndex: number;
  mode: Mode;
  title: string;
  prompt: string;
  note: string;
  fallacy?: string;
  explanation?: string;
  choices?: string[];
  correctIndex?: number;
}

export interface AuthoredLectureDraft {
  lectureId: string;
  chapterIndex: number;
  chapterTitle: string;
  title: string;
  description: string;
  script: WhiteboardScript;
  checkpoints: RawAuthoredCheckpoint[];
}

export interface CourseJobLessonRef {
  lessonId: string;
  chapterIndex: number;
  chapterTitle: string;
  title: string;
  duration: number;
  checkpointCount: number;
  boardCount: number;
}

export interface CourseGenerationJob {
  id: string;
  ownerId: string;
  status: CourseJobStatus;
  syllabusFileName: string;
  requestedModel: string;
  activeModel: string;
  voiceCode: string;
  targetLessonCount: number | null;
  autonomous?: boolean;
  autoPublish?: boolean;
  proposedPlan?: CourseBlueprint;
  courseId: string | null;
  courseTitle: string;
  chapterCount: number;
  totalLessons: number;
  completedLessons: number;
  percent: number;
  currentStep: string;
  lessons: CourseJobLessonRef[];
  repairedUpTo?: number;
  ttsEngineNote?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export const MIN_SUGGESTED_LESSONS = 20;
export const MAX_LESSONS = 30;

let jobsInitialized = false;
const activeRunners = new Map<string, Promise<void>>();
const runnerHeartbeats = new Map<string, number>();

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function cleanText(v: unknown, max: number) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function jobsDb() {
  const d = db();
  if (jobsInitialized) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS course_jobs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_course_jobs_created ON course_jobs(created_at DESC);
    CREATE TABLE IF NOT EXISTS course_job_sources (
      job_id TEXT PRIMARY KEY,
      syllabus_text TEXT NOT NULL,
      extra_notes TEXT,
      scripts_json TEXT
    );
  `);
  // Ensure scripts_json column exists if table was created earlier
  try {
    d.exec('ALTER TABLE course_job_sources ADD COLUMN scripts_json TEXT');
  } catch {
    // Column already exists
  }
  jobsInitialized = true;
  return d;
}

function saveJob(job: CourseGenerationJob): CourseGenerationJob {
  job.updatedAt = new Date().toISOString();
  runnerHeartbeats.set(job.id, Date.now());
  jobsDb()
    .prepare('INSERT OR REPLACE INTO course_jobs (id, owner_id, created_at, data) VALUES (?, ?, ?, ?)')
    .run(job.id, job.ownerId, job.createdAt, JSON.stringify(job));
  scheduleDatabaseCloudSync();
  return job;
}

export function getCourseJob(id: string): CourseGenerationJob {
  const row = jobsDb().prepare('SELECT data FROM course_jobs WHERE id = ?').get(id) as { data: string } | undefined;
  if (!row) throw new AppError('Không tìm thấy tiến trình tạo khoá học.', 404);
  return JSON.parse(row.data) as CourseGenerationJob;
}

export function listCourseJobs(limit = 20): CourseGenerationJob[] {
  const jobs = (
    jobsDb()
      .prepare('SELECT data FROM course_jobs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(50, Math.max(1, limit))) as Array<{ data: string }>
  ).map((r) => JSON.parse(r.data) as CourseGenerationJob);

  if (process.env.ROLEFLIP_DISABLE_AUTO_RESUME !== '1') {
    for (const j of jobs) {
      if (j.status === 'planning' || j.status === 'scripting' || j.status === 'voicing') {
        try {
          ensureCourseJobRunning(j.id);
        } catch {
          // ignore
        }
      }
    }
  }
  return jobs;
}

function getJobSource(jobId: string): { syllabusText: string; extraNotes: string } {
  const row = jobsDb()
    .prepare('SELECT syllabus_text, extra_notes FROM course_job_sources WHERE job_id = ?')
    .get(jobId) as { syllabus_text: string; extra_notes: string | null } | undefined;
  return {
    syllabusText: row?.syllabus_text || '',
    extraNotes: row?.extra_notes || '',
  };
}

export function getJobDraftScripts(jobId: string): AuthoredLectureDraft[] {
  const row = jobsDb()
    .prepare('SELECT scripts_json FROM course_job_sources WHERE job_id = ?')
    .get(jobId) as { scripts_json: string | null } | undefined;
  if (!row?.scripts_json) return [];
  try {
    return JSON.parse(row.scripts_json) as AuthoredLectureDraft[];
  } catch {
    return [];
  }
}

export function saveJobDraftScripts(jobId: string, drafts: AuthoredLectureDraft[]) {
  jobsDb()
    .prepare(
      `INSERT INTO course_job_sources (job_id, syllabus_text, extra_notes, scripts_json)
       VALUES (?, '', '', ?)
       ON CONFLICT(job_id) DO UPDATE SET scripts_json = excluded.scripts_json`,
    )
    .run(jobId, JSON.stringify(drafts));
  scheduleDatabaseCloudSync();
}

export async function extractSyllabusPdfText(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new AppError('Tệp đề cương PDF tối đa 20 MB.', 413);
  if (!(await file.slice(0, 1024).text()).includes('%PDF-'))
    throw new AppError('Vui lòng tải lên tệp định dạng PDF hợp lệ.', 400);
  const { getDocumentProxy, extractText } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), { maxImageSize: 16_777_216 });
  try {
    if (pdf.numPages > 150) throw new AppError('Đề cương PDF tối đa 150 trang.', 413);
    const { text } = await extractText(pdf, { mergePages: false });
    const merged = text
      .map((p, i) => `--- Trang ${i + 1} ---\n${p.replace(/\s+/g, ' ').trim()}`)
      .filter((p) => p.length > 20)
      .join('\n\n')
      .trim();
    if (merged.length < 30)
      throw new AppError('Không đọc được văn bản từ PDF này. Vui lòng dùng PDF có lớp văn bản.', 422);
    return merged.slice(0, 120_000);
  } finally {
    await pdf.loadingTask.destroy();
  }
}

// ---------------------------------------------------------------- Free-Tier Gemini Flash (High Thinking) Caller
const FREE_FLASH_HIGH_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
] as const;

type JsonSchema = Record<string, unknown>;

async function callGeminiCarbonJson<T>(
  instruction: string,
  payload: unknown,
  schema: JsonSchema,
  timeoutMs = 140_000,
): Promise<{ output: T; modelUsed: string } | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key || process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN === '1') return null;
  const rawPrimary = (process.env.GEMINI_SYLLABUS_MODEL || 'gemini-3.5-flash').trim();
  const primary = /^gemini-4-(?:carbon|neon|argon)$/.test(rawPrimary)
    ? 'gemini-3.5-flash'
    : rawPrimary;
  const candidates = Array.from(new Set([primary, ...FREE_FLASH_HIGH_MODELS]));

  for (const model of candidates) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(model)) continue;
    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      maxOutputTokens: 65536,
      thinkingConfig: { thinkingLevel: 'HIGH' },
    };

    try {
      let res: Response | null = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 3800 * attempt));
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(payload) }] }],
            generationConfig,
          }),
          signal: AbortSignal.timeout(timeoutMs),
          cache: 'no-store',
        });
        if (![429, 500, 502, 503].includes(res.status)) break;
        await res.body?.cancel().catch(() => {});
      }
      if (!res) continue;
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        if ([404, 429, 500, 502, 503].includes(res.status)) continue;
        return null;
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('')
        .trim();
      if (!text) continue;
      return { output: JSON.parse(text) as T, modelUsed: `${model} (High Thinking)` };
    } catch {
      continue;
    }
  }
  return null;
}

// ---------------------------------------------------------------- Gate 1: Course Structure (20–30 Lectures)
const blueprintSchema: JsonSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    code: { type: 'string' },
    shortDescription: { type: 'string' },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          lessons: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                summary: { type: 'string' },
                keyTopics: { type: 'array', items: { type: 'string' } },
              },
              required: ['title', 'summary', 'keyTopics'],
            },
          },
        },
        required: ['title', 'lessons'],
      },
    },
  },
  required: ['title', 'code', 'shortDescription', 'chapters'],
};

function normalizeBlueprint(raw: unknown, fallbackTitle?: string): CourseBlueprint {
  const o = (raw || {}) as Record<string, unknown>;
  const chaptersRaw = Array.isArray(o.chapters) ? o.chapters : [];
  const chapters: ProposedChapter[] = chaptersRaw
    .slice(0, 12)
    .map((ch, cIdx) => {
      const co = (ch || {}) as Record<string, unknown>;
      const lessonsRaw = Array.isArray(co.lessons) ? co.lessons : [];
      const lessons: ProposedLecture[] = lessonsRaw
        .slice(0, 15)
        .map((l, lIdx) => {
          const lo = (l || {}) as Record<string, unknown>;
          const topics = Array.isArray(lo.keyTopics)
            ? lo.keyTopics.map((k) => cleanText(k, 90)).filter(Boolean).slice(0, 5)
            : [];
          return {
            id: typeof lo.id === 'string' && lo.id ? lo.id : `lec-${cIdx + 1}-${lIdx + 1}-${randomUUID().slice(0, 4)}`,
            title: cleanText(lo.title, 140) || `Bài ${lIdx + 1}`,
            summary: cleanText(lo.summary, 320) || 'Lý thuyết trọng tâm và ví dụ vận dụng trên bảng trắng.',
            keyTopics: topics.length >= 2 ? topics : ['Khái niệm nền tảng', 'Cơ chế hoạt động', 'Ví dụ thực hành'],
            included: lo.included !== false,
          };
        })
        .filter((l) => l.title.length > 0);
      return {
        id: typeof co.id === 'string' && co.id ? co.id : `chap-${cIdx + 1}-${randomUUID().slice(0, 4)}`,
        title: cleanText(co.title, 140) || `Chương ${cIdx + 1}`,
        lessons,
      };
    })
    .filter((c) => c.lessons.length > 0);

  return {
    title: cleanText(o.title, 140) || fallbackTitle?.trim() || 'Khoá học từ Đề cương',
    code: cleanText(o.code, 24).replace(/[^A-Za-z0-9_-]/g, '') || 'AI' + Math.floor(100 + Math.random() * 899),
    shortDescription:
      cleanText(o.shortDescription, 420) ||
      'Khoá học bảng trắng tương tác gồm lý thuyết chi tiết và ví dụ từng bước.',
    chapters,
  };
}

function buildFallbackBlueprint(syllabus: string, target: number | null, customTitle?: string): CourseBlueprint {
  const lines = syllabus
    .replace(/---\s*Trang\s*\d+\s*---/g, '\n')
    .split(/\n+|(?<=[.;])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8);
  const title =
    customTitle?.trim() ||
    lines.find((l) => l.length >= 10 && l.length <= 90)?.slice(0, 80) ||
    'Khoá học từ Đề cương';

  const count = clamp(target || MIN_SUGGESTED_LESSONS, 1, MAX_LESSONS);
  const per = Math.max(1, Math.ceil(lines.length / count));
  const allLessons: ProposedLecture[] = Array.from({ length: count }, (_, i) => {
    const slice = lines.slice(i * per, (i + 1) * per);
    const snippet = (slice.join(' ') || title).slice(0, 300);
    const topics = snippet
      .split(/[.,;:]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 5)
      .slice(0, 4);
    return {
      id: `lec-${i + 1}-${randomUUID().slice(0, 4)}`,
      title: `Bài ${i + 1}: ${(topics[0] || `Chủ đề trọng tâm ${i + 1}`).slice(0, 65)}`,
      summary: snippet.slice(0, 200),
      keyTopics: topics.length >= 2 ? topics : ['Khái niệm cốt lõi', 'Quy trình thực hiện', 'Ví dụ minh hoạ'],
      included: true,
    };
  });

  const chapters: ProposedChapter[] = [];
  const perChapter = Math.max(2, Math.ceil(count / Math.max(2, Math.min(6, Math.ceil(count / 4)))));
  for (let c = 0; c < allLessons.length; c += perChapter) {
    chapters.push({
      id: `chap-${chapters.length + 1}-${randomUUID().slice(0, 4)}`,
      title: `Chương ${chapters.length + 1}: Học phần ${chapters.length + 1}`,
      lessons: allLessons.slice(c, c + perChapter),
    });
  }

  return {
    title,
    code: 'AI' + Math.floor(100 + Math.random() * 899),
    shortDescription: `Khoá học bảng trắng tương tác được chia nhỏ thành ${count} bài giảng từ đề cương «${title}».`,
    chapters,
  };
}

// ---------------------------------------------------------------- Gate 2: Author Scripts (No VBee Yet!)
const BOARD_LAYOUTS: WhiteboardLayout[] = [
  'notes',
  'flow',
  'compare',
  'code',
  'illustration',
  'graph',
  'diagram_graph',
];

const SCHEMA_ACTION_TYPES: WhiteboardActionType[] = [
  'write',
  'node',
  'left',
  'right',
  'code',
  'draw_container',
  'draw_item',
  'plot_axes',
  'plot_curve',
  'plot_point',
  'plot_bar',
  'graph_vertex',
  'graph_edge',
  'circle',
  'underline',
  'highlight',
  'note',
];

const ACTION_TYPES: WhiteboardActionType[] = [...SCHEMA_ACTION_TYPES, 'none'];

const CONTAINER_KINDS: WhiteboardContainerKind[] = ['basket', 'cart', 'set_oval', 'venn', 'box'];
const OBJECT_ICONS: WhiteboardObjectIcon[] = [
  'apple',
  'orange',
  'banana',
  'grape',
  'strawberry',
  'watermelon',
  'book',
  'ball',
  'star',
  'coin',
  'cube',
  'person',
  'laptop',
  'card',
  'flask',
  'gem',
];
const CURVE_KINDS: WhiteboardCurveKind[] = [
  'linear',
  'quadratic',
  'cubic',
  'sine',
  'cosine',
  'exp',
  'log',
  'sqrt',
  'hyperbola',
  'bell',
];

const boardSchema: JsonSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['theory', 'example', 'summary'] },
    title: { type: 'string' },
    layout: { type: 'string', enum: BOARD_LAYOUTS },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          narration: { type: 'string' },
          action: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: SCHEMA_ACTION_TYPES },
              text: { type: 'string' },
              style: { type: 'string', enum: ['heading', 'bullet', 'plain', 'formula', 'result'] },
              target: { type: 'integer' },
              containerKind: { type: 'string', enum: CONTAINER_KINDS },
              icon: { type: 'string', enum: OBJECT_ICONS },
              zone: { type: 'string', enum: ['inside', 'left', 'intersection', 'right', 'outside'] },
              curve: { type: 'string', enum: CURVE_KINDS },
              asVector: { type: 'boolean' },
              from: { type: 'integer' },
              to: { type: 'integer' },
            },
            required: ['type', 'text'],
          },
        },
        required: ['narration', 'action'],
      },
    },
  },
  required: ['kind', 'title', 'layout', 'steps'],
};

const theorySchema: JsonSchema = {
  type: 'object',
  properties: { description: { type: 'string' }, boards: { type: 'array', items: boardSchema } },
  required: ['description', 'boards'],
};

const examplesSchema: JsonSchema = {
  type: 'object',
  properties: {
    boards: { type: 'array', items: boardSchema },
    checkpoints: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          afterBoardIndex: { type: 'integer' },
          mode: { type: 'string', enum: ['teach', 'trap', 'apply'] },
          title: { type: 'string' },
          prompt: { type: 'string' },
          note: { type: 'string' },
          fallacy: { type: 'string' },
          explanation: { type: 'string' },
          choices: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'integer' },
        },
        required: ['afterBoardIndex', 'mode', 'title', 'prompt', 'note'],
      },
    },
  },
  required: ['boards', 'checkpoints'],
};

function getBoardRules(): string {
  const speechRule = customVoiceBilingual()
    ? `- QUY TẮC LỜI GIẢNG SONG NGỮ & PHIÊN ÂM KÝ HIỆU TOÁN BẮT BUỘC TUYỆT ĐỐI (narration & checkpoints[].prompt):
  + Giữ nguyên tự nhiên các thuật ngữ chuyên ngành nhiều chữ bằng tiếng Anh chuẩn quốc tế (ví dụ: "Dynamic Programming", "Time Complexity", "Injection", "Bijection", "Eigenvalue") kết hợp tiếng Việt sư phạm ấm áp; KHÔNG đặt thuật ngữ trong dấu ngoặc đơn — hãy dùng dấu phẩy tự nhiên (ví dụ: "phép giao, hay Intersection,").
  + ĐẶC BIỆT BẮT BUỘC 100%: Trong "narration" và "prompt" (văn bản đọc thành giọng nói), TẤT CẢ biến số có chỉ số như x1, x2, X1, X2, x₁, x₂, y1, y2, v1, v2, a1, a2, xn, aij và biểu thức/ký hiệu toán học (như f(x1) = f(x2), 2x1 + 3, ax + b, x1^2, f⁻¹, ℝ, ∈, ∉, ∪, ∩, ⇒) BẮT BUỘC PHẢI ĐƯỢC PHIÊN ÂM THẲNG RA CHỮ TIẾNG VIỆT ĐỌC MƯỢT NGAY TỪ ĐẦU: viết là "ích một", "ích hai", "ép ích một bằng ép ích hai", "hai ích một cộng ba", "a ích cộng bê", "ích một bình phương", "ép nghịch đảo", "tập số thực rờ", "ích thuộc a", "a hợp bê", "suy ra". TUYỆT ĐỐI CẤM viết thô "x1", "x2", "X1", "X2", "x₁", "x₂", "f⁻¹", "ℝ" trong "narration"!`
    : `- QUY TẮC VIỆT HÓA LỜI GIẢNG & CHỈ SỐ TOÁN (narration) BẮT BUỘC CHO TTS: Trong trường "narration" và "prompt", TẤT CẢ biến số có chỉ số (x1, x2, X1, X2 -> "ích một", "ích hai") và từ tiếng Anh phải được viết thành chữ tiếng Việt đọc tự nhiên (ví dụ: "document" -> "đốc-kiu-mần", "Fein"/"Finn" -> "phin", "array" -> "ơ-rây", "stack" -> "xờ-tách", "queue" -> "kiu", "Big-O" -> "bích-ô").`;

  return `QUY TẮC BẢNG TRẮNG ĐỘNG & VẼ HÌNH TRỰC QUAN (bắt buộc tuyệt đối):
- TUYỆT ĐỐI KHÔNG BAO GIỜ tạo bảng chỉ có tiêu đề mà thân bảng trống hoặc ít nội dung! Mỗi bảng BẮT BUỘC có 6–9 step và ÍT NHẤT 4–6 phần tử hình vẽ/chữ/công thức/đồ thị thực sự được vẽ xuống mặt bảng.
- Mỗi "step" = 1–3 câu lời giảng tiếng Việt tự nhiên, ấm áp như giảng viên đang đứng bảng (25–50 chữ) + ĐÚNG MỘT hành động vẽ (action.text LUÔN phải điền nội dung ngắn gọn, súc tích, vừa khít khung hình).
- HỆ THỐNG LAYOUT & VẼ HÌNH TRỰC QUAN ĐA DẠNG (bắt buộc kết hợp ít nhất 2 bảng có vẽ hình minh hoạ / đồ thị / mạng đỉnh-cạnh trong mỗi bài giảng):
  1. layout="illustration" (VẼ HÌNH MINH HOẠ CỤ THỂ / TẬP HỢP / GIỎ ĐỒ / XE ĐẨY CART / BIỂU ĐỒ VENN bên trái + ghi công thức bên phải):
     + Bước đầu dùng type="draw_container" (containerKind: "cart" [xe đẩy giỏ hàng] | "basket" [giỏ đan đựng đồ/hoa quả] | "venn" [2 tập giao nhau A | B] | "set_oval" [tập hợp A; nếu minh họa Ánh xạ Nguồn → Đích thì gọi 2 bước draw_container liên tiếp: "Tập nguồn X" rồi "Tập đích Y"] | "box" [hộp/ngăn nhớ]; text ≤ 18 ký tự).
     + Các bước tiếp dùng type="draw_item" để VẼ VẬT THỂ CỤ THỂ VÀO GIỎ/TẬP (icon: "apple" | "orange" | "banana" | "grape" | "strawberry" | "watermelon" | "book" | "ball" | "star" | "coin" | "cube" | "person" | "laptop" | "flask" | "gem"; zone: "inside" | "left" | "intersection" | "right" | "outside"; text ngắn ≤ 16 ký tự VD "Táo ∈ A", "Sách ∉ A"). Kết hợp type="write" (style="formula"/"bullet", text ≤ 44 ký tự) ghi sang cột phải!
  2. layout="graph" (VẼ ĐỒ THỊ HÀM SỐ / TRỤC TOẠ ĐỘ Oxy / VECTƠ / BIỂU ĐỒ CỘT bên trái + biến đổi bên phải):
     + Bước đầu dùng type="plot_axes" (text chỉ ghi ký hiệu 2 trục ngắn gọn cách nhau bởi |, VD: "x | y" hoặc "t | f(t)").
     + Dùng type="plot_curve" (curve: "linear" | "quadratic" | "cubic" | "sine" | "cosine" | "exp" | "log" | "sqrt" | "hyperbola" | "bell"; text ngắn ≤ 18 ký tự VD "y = 2x + 1", "y = x²"); type="plot_point" (text ≤ 16 ký tự VD "A(2, 4)", asVector: true nếu vẽ vectơ); hoặc type="plot_bar" (text ≤ 14 ký tự VD "Nhóm A: 75"). Kết hợp type="write" (text ≤ 44 ký tự) ghi nhận xét bên phải.
  3. layout="diagram_graph" (VẼ ĐỒ THỊ ĐỈNH - CẠNH / CÂY NHỊ PHÂN / QUAN HỆ):
     + Dùng type="graph_vertex" (text CỰC NGẮN ≤ 14 ký tự để nằm gọn trong đỉnh, VD: "Tập U", "Tập A", "Root (8)", "v₁") và type="graph_edge" (from: chỉ số đỉnh nguồn 0..N-1, to: chỉ số đỉnh đích, text ngắn ≤ 14 ký tự VD "A ∩ B", "w = 5") kèm type="write" giải thích bên phải.
  4. layout="flow" (type="node" vẽ các khối quy trình nối mũi tên, text ≤ 28 ký tự/node), layout="compare" (type="left" / "right" so sánh 2 cột Đúng vs Sai, ≤ 42 ký tự), layout="code" (type="code"), layout="notes" (type="write" với style: heading | bullet | formula | result | plain; với formula/result đóng khung ≤ 48 ký tự).
  5. Chú thích bút màu: circle / underline / highlight / note (target = chỉ số 0..N-1 của phần tử ĐÃ vẽ trên bảng đó).
- Ký hiệu toán trên mặt bảng (action.text) dùng trực tiếp Unicode chuẩn (∈, ∉, ⊂, ⊆, ∪, ∩, ∅, ∀, ∃, ⇒, ⇔, ≤, ≥, ≠, ∑, ∫, √, ℝ, α, β, λ, x₁, x₂, x², f⁻¹), KHÔNG để mã LaTeX thô như \\in, \\cup, $...$.
${speechRule}`;
}

interface TheoryResult {
  description: string;
  boards: WhiteboardBoard[];
}
interface ExamplesResult {
  boards: WhiteboardBoard[];
  checkpoints: RawAuthoredCheckpoint[];
}

function deriveBoardLineFromNarration(narration: string, max = 64): string {
  const stripped = narration
    .replace(/^(?:Chào các bạn[^,]*,?|Bây giờ,?|Tiếp theo,?|Trước hết,?|Ở đây,?|Như vậy,?|Ta thấy rằng,?)\s*/i, '')
    .trim();
  const clause = (stripped.split(/[.!?…;]/)[0] || stripped).trim();
  if (clause.length <= max) return clause;
  return clause.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

export function sanitizeBoards(raw: unknown): WhiteboardBoard[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 40)
    .map((b) => {
      const o = (b || {}) as Record<string, unknown>;
      const kind = (['theory', 'example', 'summary'] as const).includes(o.kind as 'theory')
        ? (o.kind as WhiteboardBoard['kind'])
        : 'theory';
      const layout = BOARD_LAYOUTS.includes(o.layout as WhiteboardLayout)
        ? (o.layout as WhiteboardLayout)
        : 'notes';
      const steps = (Array.isArray(o.steps) ? o.steps : [])
        .slice(0, 24)
        .map((s) => {
          const so = (s || {}) as Record<string, unknown>;
          const narration = cleanText(so.narration, 900);
          const a = (so.action || {}) as Record<string, unknown>;
          let type = ACTION_TYPES.includes(a.type as WhiteboardActionType)
            ? (a.type as WhiteboardActionType)
            : 'write';
          const isPureMark = type === 'circle' || type === 'underline' || type === 'highlight';
          const rawActionText =
            a.text ?? a.label ?? a.formula ?? a.content ?? '';
          let text =
            type === 'code'
              ? String(rawActionText).slice(0, 400).trim()
              : cleanText(rawActionText, 120);

          if ((type === 'none' || !text) && !isPureMark) {
            if (type === 'none') {
              type =
                layout === 'flow'
                  ? 'node'
                  : layout === 'code'
                    ? 'code'
                    : layout === 'compare'
                      ? 'left'
                      : 'write';
            }
            if (!text && type !== 'draw_container' && type !== 'plot_axes') {
              text = deriveBoardLineFromNarration(narration, layout === 'flow' ? 32 : 64);
            }
          }

          const action: WhiteboardAction = { type };
          if (text) action.text = text;
          if (['heading', 'bullet', 'plain', 'formula', 'result'].includes(String(a.style)))
            action.style = a.style as WhiteboardAction['style'];
          if (Number.isInteger(a.target) && (a.target as number) >= 0) action.target = a.target as number;
          if (CONTAINER_KINDS.includes(a.containerKind as WhiteboardContainerKind))
            action.containerKind = a.containerKind as WhiteboardContainerKind;
          if (OBJECT_ICONS.includes(a.icon as WhiteboardObjectIcon))
            action.icon = a.icon as WhiteboardObjectIcon;
          if (['inside', 'left', 'intersection', 'right', 'outside'].includes(String(a.zone)))
            action.zone = a.zone as WhiteboardAction['zone'];
          if (CURVE_KINDS.includes(a.curve as WhiteboardCurveKind))
            action.curve = a.curve as WhiteboardCurveKind;
          if (typeof a.asVector === 'boolean') action.asVector = a.asVector;
          if (Array.isArray(a.coord) && a.coord.length >= 2 && Number.isFinite(Number(a.coord[0])) && Number.isFinite(Number(a.coord[1]))) {
            action.coord = [Number(a.coord[0]), Number(a.coord[1])];
          }
          if (typeof a.value === 'number' && Number.isFinite(a.value)) action.value = a.value;
          if (Number.isInteger(a.from) && (a.from as number) >= 0) action.from = a.from as number;
          if (Number.isInteger(a.to) && (a.to as number) >= 0) action.to = a.to as number;
          if (typeof a.directed === 'boolean') action.directed = a.directed;
          return { narration, action };
        })
        .filter((s) => s.narration.length >= 2);

      // Guarantee every board draws rich visible body elements (never just a title + annotations!)
      const substantiveTypes = new Set<WhiteboardActionType>([
        'write',
        'node',
        'left',
        'right',
        'code',
        'draw_container',
        'draw_item',
        'plot_axes',
        'plot_curve',
        'plot_point',
        'plot_bar',
        'graph_vertex',
        'graph_edge',
      ]);
      let substantiveCount = steps.filter((st) => substantiveTypes.has(st.action.type)).length;
      if (substantiveCount < Math.min(3, steps.length)) {
        for (const st of steps) {
          if (!substantiveTypes.has(st.action.type)) {
            st.action = {
              type: layout === 'flow' ? 'node' : layout === 'code' ? 'code' : 'write',
              text: deriveBoardLineFromNarration(st.narration, layout === 'flow' ? 32 : 64),
              style: 'bullet',
            };
            substantiveCount++;
            if (substantiveCount >= 3) break;
          }
        }
      }

      return { kind, layout, title: cleanText(o.title, 90) || 'Nội dung', steps };
    })
    .filter((b) => b.steps.length > 0);
}

function fallbackScript(
  courseTitle: string,
  chapterTitle: string,
  plan: { title: string; summary: string; keyTopics: string[] },
): {
  description: string;
  script: WhiteboardScript;
  checkpoints: RawAuthoredCheckpoint[];
} {
  const t =
    plan.keyTopics.length >= 3
      ? plan.keyTopics
      : [...plan.keyTopics, 'Khái niệm cốt lõi', 'Cơ chế', 'Lưu ý thực hành'].slice(0, 3);
  const boards: WhiteboardBoard[] = [
    {
      kind: 'theory',
      title: plan.title.replace(/^Bài \d+:\s*/, '').slice(0, 60),
      layout: 'illustration',
      steps: [
        {
          narration: `Chào các bạn, hôm nay chúng ta cùng tìm hiểu bài ${plan.title} thuộc ${chapterTitle} qua hình ảnh trực quan.`,
          action: { type: 'draw_container', containerKind: 'basket', text: `Mô hình: ${t[0].slice(0, 22)}` },
        },
        {
          narration: `Trước hết, thành phần cốt lõi đầu tiên nằm trong mô hình này là ${t[0]}.`,
          action: { type: 'draw_item', icon: 'apple', text: t[0].slice(0, 18) },
        },
        {
          narration: `Tiếp theo, phần tử thứ hai kết hợp chặt chẽ cùng nó là ${t[1]}.`,
          action: { type: 'draw_item', icon: 'orange', text: t[1].slice(0, 18) },
        },
        {
          narration: `Từ mô hình trực quan bên trái, ta rút ra quy luật tổng quát kết nối ${t[0]} và ${t[1]}.`,
          action: { type: 'write', text: `${t[0]} ⇒ ${t[1]}`.slice(0, 56), style: 'formula' },
        },
        {
          narration: `Và lưu ý điều kiện thực hành quan trọng gắn với ${t[2]}.`,
          action: { type: 'write', text: t[2], style: 'bullet' },
        },
      ],
    },
    {
      kind: 'theory',
      title: 'Quy trình & Cơ chế hoạt động',
      layout: 'flow',
      steps: [
        {
          narration: `Bước một, ta phân tích dữ kiện đầu vào gắn với ${t[0]}.`,
          action: { type: 'node', text: '1. Phân tích đầu vào' },
        },
        {
          narration: `Bước hai, áp dụng quy tắc của ${t[1]} theo đúng trình tự.`,
          action: { type: 'node', text: '2. Áp dụng quy tắc' },
        },
        {
          narration: 'Bước ba, đối chiếu điều kiện biên và kiểm chứng lại kết quả.',
          action: { type: 'node', text: '3. Kiểm chứng kết quả' },
        },
        {
          narration: 'Tô sáng bước kiểm chứng để không bao giờ kết luận vội.',
          action: { type: 'highlight', target: 2 },
        },
      ],
    },
    {
      kind: 'example',
      title: 'Ví dụ 1: Giải chi tiết từng bước',
      layout: 'notes',
      steps: [
        {
          narration: `Bây giờ ta sang ví dụ thực tế đầu tiên để áp dụng trực tiếp lý thuyết vừa học về ${t[0]}.`,
          action: { type: 'write', text: `Bài toán thực hành: ${t[0]}`.slice(0, 58), style: 'heading' },
        },
        {
          narration: 'Ta tóm tắt các dữ kiện đã cho và kiểm tra điều kiện áp dụng.',
          action: { type: 'write', text: 'Bước 1: Kiểm tra dữ kiện & điều kiện', style: 'bullet' },
        },
        {
          narration: `Áp dụng cơ chế ${t[1]} để biến đổi sang kết quả trung gian.`,
          action: { type: 'write', text: `Bước 2: Biến đổi theo ${t[1]}`.slice(0, 58), style: 'formula' },
        },
        {
          narration: 'Đối chiếu lại với yêu cầu đề bài, ta thu được đáp số hoàn chỉnh.',
          action: { type: 'write', text: 'Kết luận: Đáp số thoả mãn điều kiện ✓', style: 'result' },
        },
      ],
    },
    {
      kind: 'summary',
      title: 'Tổng kết bài học',
      layout: 'notes',
      steps: [
        {
          narration: `Tổng kết lại, các bạn hãy nắm vững ba điểm cốt lõi: ${t.slice(0, 3).join(', ')}.`,
          action: { type: 'write', text: t.slice(0, 3).join(' → ').slice(0, 60), style: 'formula' },
        },
      ],
    },
  ];

  return {
    description: plan.summary.slice(0, 260) || courseTitle,
    script: { boards },
    checkpoints: [
      {
        afterBoardIndex: 1,
        mode: 'teach',
        title: `Giải thích ${t[0]}`.slice(0, 80),
        prompt: `Bằng lời của riêng bạn, hãy giải thích lại khái niệm «${t[0]}» và lấy một ví dụ ngắn.`,
        note: 'Sinh viên tự diễn đạt đúng bản chất và có ví dụ.',
      },
      {
        afterBoardIndex: 2,
        mode: 'trap',
        title: 'Soi bẫy quy trình',
        prompt:
          'Fein cho rằng chỉ cần áp dụng công thức ở bước 2 là đủ, không cần bước kiểm chứng điều kiện biên. Lập luận đó sai ở đâu?',
        note: 'Chỉ ra rủi ro sai kết quả khi bỏ qua điều kiện biên.',
        fallacy: 'Bỏ qua bước kiểm chứng điều kiện biên.',
        explanation: 'Cần kiểm tra điều kiện biên để loại các nghiệm hoặc trường hợp không hợp lệ.',
      },
      {
        afterBoardIndex: 3,
        mode: 'apply',
        title: 'Vận dụng vào bài toán ngắn',
        prompt: 'Khi giải bài toán trong ví dụ vừa rồi, thao tác nào phải được thực hiện đầu tiên?',
        note: 'Chọn bước kiểm tra dữ kiện & điều kiện.',
        choices: [
          'Tóm tắt dữ kiện và kiểm tra điều kiện áp dụng',
          'Ghi ngay đáp số cuối cùng mà không cần biến đổi',
          'Bỏ qua các giả thiết đề bài đã cho',
          'Thay số ngẫu nhiên không theo quy tắc',
        ],
        correctIndex: 0,
        explanation: 'Luôn phải tóm tắt dữ kiện và kiểm tra điều kiện áp dụng trước khi biến đổi.',
      },
    ],
  };
}

async function authorLessonScript(
  courseTitle: string,
  chapterTitle: string,
  plan: ProposedLecture,
  syllabus: string,
  neighbors: { prev?: string; next?: string },
  onModel: (m: string) => void,
) {
  const theoryInstruction = `Bạn là giảng viên đại học xuất sắc, đang đứng giảng trực tiếp trên bảng trắng tương tác (phong cách Khan Academy / 3Blue1Brown).
Hãy viết PHẦN LÝ THUYẾT CHI TIẾT cho bài học này (thời lượng toàn bài khoảng 10–15 phút).
Trình tự sư phạm bắt buộc:
1. Đặt vấn đề & mục tiêu bài học (1 bảng đầy đủ ý chính).
2. Trực giác đời thường bằng HÌNH VẼ MINH HOẠ TRỰC QUAN trước khi đưa định nghĩa (1 bảng BẮT BUỘC dùng layout="illustration" — ví dụ dạy Tập hợp & Phần tử thì vẽ containerKind="cart" hoặc "basket" đựng quả táo, quả cam, quả chuối và một vật ở ngoài giỏ zone="outside"; dạy Giao/Hợp thì vẽ containerKind="venn"; dạy Mảng/Bộ nhớ thì vẽ containerKind="box").
3. Định nghĩa chính xác & giải thích từng ký hiệu/thuật ngữ (1–2 bảng đầy đủ công thức và giải nghĩa).
4. Cơ chế hoạt động / đồ thị / sơ đồ mạng giải thích rõ "vì sao" từng bước (2 bảng, BẮT BUỘC có ít nhất 1 bảng dùng layout="graph" [plot_axes + plot_curve + plot_point/plot_bar] nếu bài có hàm số/phương trình/độ phức tạp/thống kê, HOẶC layout="diagram_graph" [graph_vertex + graph_edge] nếu bài có cây/đồ thị/ánh xạ/quan hệ, kết hợp layout="flow" hoặc "code").
5. Trường hợp đặc biệt & lỗi sinh viên hay nhầm nhất (1 bảng, ưu tiên layout="compare" Đúng vs Sai).
Tạo 6–7 bảng (kind="theory"), mỗi bảng 6–9 step, tổng lời giảng phần lý thuyết khoảng 1.400–1.800 chữ tiếng Việt.
Chỉ dạy đúng phạm vi bài này (bài trước: ${neighbors.prev || 'không có'}; bài sau: ${neighbors.next || 'không có'}).
${getBoardRules()}`;

  const examplesInstruction = `Bạn là giảng viên đại học xuất sắc đang đứng bảng trắng tương tác. Tiếp nối phần lý thuyết của bài học này, hãy viết PHẦN VÍ DỤ MINH HOẠ & TỔNG KẾT:
- Tạo 2–3 bảng kind="example": mỗi bảng giải chi tiết MỘT ví dụ cụ thể từ cơ bản đến nâng cao (7–10 step mỗi ví dụ): nêu đề bài/tình huống thực tế → tóm tắt dữ kiện → áp dụng từng bước lý thuyết → kiểm tra và đóng khung kết quả bằng style="result". Dùng circle/highlight/note để nhấn mạnh chỗ mấu chốt.
- Tạo 1 bảng cuối kind="summary" (4–5 step) tóm tắt toàn bài.
- Tổng lời giảng phần ví dụ + tóm tắt khoảng 800–1.100 chữ tiếng Việt.
- checkpoints: Tạo 3–4 điểm dừng đối thoại cho trợ lý Fein (giả định phần lý thuyết phía trước có 6 bảng mang chỉ số 0..5, và các bảng ví dụ của bạn bắt đầu từ chỉ số 6):
  + Điểm dừng 1 (afterBoardIndex = 2, mode = "teach"): yêu cầu sinh viên diễn đạt lại khái niệm/trực giác cốt lõi của bài bằng lời riêng.
  + Điểm dừng 2 (afterBoardIndex = 5, mode = "trap"): đưa một mệnh đề bẫy sinh viên hay nhầm trong phần lý thuyết (có fallacy + explanation).
  + Điểm dừng 3 (afterBoardIndex = 6, mode = "apply"): bài toán ngắn trắc nghiệm 4 đáp án khác nhau dựa trên phương pháp giải ở Ví dụ 1 (correctIndex 0..3 + explanation).
${getBoardRules()}`;

  const [theory, ex] = await Promise.all([
    callGeminiCarbonJson<TheoryResult>(
      theoryInstruction,
      { courseTitle, chapterTitle, lesson: plan, syllabusExcerpt: syllabus.slice(0, 20_000) },
      theorySchema,
      180_000,
    ),
    callGeminiCarbonJson<ExamplesResult>(
      examplesInstruction,
      { courseTitle, chapterTitle, lesson: plan, syllabusExcerpt: syllabus.slice(0, 12_000) },
      examplesSchema,
      180_000,
    ),
  ]);

  const theoryBoards = sanitizeBoards(theory?.output?.boards).map((b) => ({ ...b, kind: 'theory' as const }));
  const exBoards = sanitizeBoards(ex?.output?.boards);
  if (theory) onModel(theory.modelUsed);
  else if (ex) onModel(ex.modelUsed);
  if (theoryBoards.length < 3 || !exBoards.length) return null;

  const adjustedCheckpoints = (ex?.output?.checkpoints || []).map((cp) => {
    const rawIdx = Number.isFinite(cp.afterBoardIndex) ? Math.trunc(cp.afterBoardIndex) : 0;
    const mappedIdx =
      rawIdx >= 6
        ? theoryBoards.length + Math.max(0, rawIdx - 6)
        : rawIdx >= 4
          ? theoryBoards.length - 1
          : Math.min(Math.max(1, rawIdx), Math.max(1, theoryBoards.length - 2));
    return { ...cp, afterBoardIndex: mappedIdx };
  });

  return {
    description: cleanText(theory?.output?.description, 700) || plan.summary,
    script: { boards: [...theoryBoards, ...exBoards] },
    checkpoints: adjustedCheckpoints,
  };
}

function buildCheckpoints(
  raw: RawAuthoredCheckpoint[],
  boardEnds: number[],
  stepTimings: { start: number; end: number }[],
  duration: number,
): Checkpoint[] {
  const used = new Set<number>();
  const out: Checkpoint[] = [];
  for (const [idx, r] of raw.slice(0, 8).entries()) {
    const bi = clamp(Math.trunc(Number(r.afterBoardIndex) || 0), 0, Math.max(0, boardEnds.length - 1));
    let at = Number(Math.min(duration, Math.max(0.5, boardEnds[bi] ?? duration)).toFixed(2));
    while (used.has(at) && at > 1) at = Number((at - 0.25).toFixed(2));
    if (used.has(at)) continue;
    used.add(at);

    const prevEnd = bi > 0 ? boardEnds[bi - 1] : 0;
    const reviewStart = Number(
      Math.max(0, Math.min(at - 0.2, prevEnd || stepTimings[0]?.start || 0)).toFixed(2),
    );
    const mode: Mode = ['teach', 'trap', 'apply'].includes(r.mode) ? r.mode : 'teach';
    const cp: Checkpoint = {
      id: `cp-${idx + 1}-${randomUUID().slice(0, 6)}`,
      at,
      reviewStart,
      mode,
      title: cleanText(r.title, 140) || `Điểm dừng ${idx + 1}`,
      prompt: cleanText(r.prompt, 1400) || 'Hãy giải thích lại ý chính vừa học bằng lời của bạn.',
      note: cleanText(r.note, 500) || 'Đối chiếu với phần bảng trắng vừa giảng.',
    };
    if (mode === 'trap') {
      cp.fallacy = cleanText(r.fallacy, 280) || 'Nhầm lẫn điều kiện áp dụng.';
      cp.explanation = cleanText(r.explanation, 1200) || 'Đối chiếu lại quy tắc trên bảng trắng.';
    } else if (mode === 'apply') {
      const choices: string[] = [];
      for (const c of r.choices || []) {
        const v = cleanText(c, 380);
        if (v && !choices.some((x) => x.toLocaleLowerCase('vi') === v.toLocaleLowerCase('vi')))
          choices.push(v);
      }
      while (choices.length < 4) choices.push(`Phương án ${String.fromCharCode(65 + choices.length)}`);
      cp.choices = choices.slice(0, 4);
      cp.correctIndex =
        Number.isInteger(r.correctIndex) && r.correctIndex! >= 0 && r.correctIndex! < 4
          ? r.correctIndex
          : 0;
      cp.explanation =
        cleanText(r.explanation, 1200) || `Đáp án đúng: ${cp.choices[cp.correctIndex!]}.`;
    }
    out.push(cp);
  }
  return out.sort((a, b) => a.at - b.at);
}

// ================================================================ 3-GATE TEACHER PIPELINE
/**
 * GATE 1 START: Upload PDF -> Gemini Carbon proposes Chapters & 20–30 Lectures -> Pauses at `plan_review`.
 */
export async function startSyllabusCourseJob(input: {
  file: File;
  ownerId: string;
  targetLessonCount?: number | null;
  customTitle?: string;
  courseCode?: string;
  voiceCode?: string;
  extraNotes?: string;
  autoApprove?: boolean;
  autonomous?: boolean;
  autoPublish?: boolean;
}): Promise<CourseGenerationJob> {
  const syllabusText = await extractSyllabusPdfText(input.file);
  const target =
    typeof input.targetLessonCount === 'number' &&
    Number.isFinite(input.targetLessonCount) &&
    input.targetLessonCount >= 1
      ? clamp(Math.trunc(input.targetLessonCount), 1, MAX_LESSONS)
      : null;

  const now = new Date().toISOString();
  const id = randomUUID();
  jobsDb()
    .prepare(
      'INSERT OR REPLACE INTO course_job_sources (job_id, syllabus_text, extra_notes, scripts_json) VALUES (?, ?, ?, NULL)',
    )
    .run(id, syllabusText, input.extraNotes || '');

  const job: CourseGenerationJob = {
    id,
    ownerId: input.ownerId,
    status: 'planning',
    syllabusFileName: input.file.name || 'syllabus.pdf',
    requestedModel: process.env.GEMINI_SYLLABUS_MODEL || 'gemini-3.5-flash (High Thinking)',
    activeModel: process.env.GEMINI_SYLLABUS_MODEL || 'gemini-3.5-flash (High Thinking)',
    voiceCode: input.voiceCode?.trim() || vbeeVoiceCode(),
    targetLessonCount: target,
    autonomous: Boolean(input.autonomous ?? input.autoApprove),
    autoPublish: Boolean(input.autoPublish),
    courseId: null,
    courseTitle: input.customTitle?.trim() || 'Đang phân tích đề cương PDF…',
    chapterCount: 0,
    totalLessons: target || 0,
    completedLessons: 0,
    percent: 5,
    currentStep: 'Đang phân tích đề cương PDF…',
    lessons: [],
    createdAt: now,
    updatedAt: now,
  };
  saveJob(job);
  await flushDatabaseCloudSyncNow().catch(() => {});

  const runner = runPlanningPhase(id, {
    syllabusText,
    customTitle: input.customTitle,
    courseCode: input.courseCode,
    extraNotes: input.extraNotes,
    autoApprove: Boolean(input.autonomous ?? input.autoApprove),
  }).finally(() => activeRunners.delete(id));
  activeRunners.set(id, runner);
  return job;
}

export function waitForCourseJob(jobId: string): Promise<void> {
  return activeRunners.get(jobId) ?? Promise.resolve();
}

export function isCourseJobRunnerActive(jobId: string): boolean {
  if (!activeRunners.has(jobId)) return false;
  const lastBeat = runnerHeartbeats.get(jobId) ?? 0;
  return Date.now() - lastBeat < 210_000;
}

function spawnRunnerForActiveJob(job: CourseGenerationJob): void {
  const jobId = job.id;
  runnerHeartbeats.set(jobId, Date.now());
  if (job.status === 'planning') {
    const { syllabusText, extraNotes } = getJobSource(jobId);
    const runner = runPlanningPhase(jobId, {
      syllabusText,
      customTitle: job.courseTitle !== 'Đang phân tích đề cương PDF…' ? job.courseTitle : undefined,
      extraNotes,
      autoApprove: Boolean(job.autonomous),
    }).finally(() => activeRunners.delete(jobId));
    activeRunners.set(jobId, runner);
  } else if (job.status === 'scripting') {
    const runner = runScriptingPhase(jobId, Boolean(job.autonomous)).finally(() => activeRunners.delete(jobId));
    activeRunners.set(jobId, runner);
  } else if (job.status === 'voicing') {
    const runner =
      typeof job.repairedUpTo === 'number'
        ? runAudioRepairPhase(jobId).finally(() => activeRunners.delete(jobId))
        : runVoicingPhase(jobId).finally(() => activeRunners.delete(jobId));
    activeRunners.set(jobId, runner);
  }
}

/**
 * Automatically wakes up and resumes any cloud course job (`planning` | `scripting` | `voicing`)
 * whose background runner was interrupted by serverless instance sleep or page exit.
 */
export function ensureCourseJobRunning(jobId: string): CourseGenerationJob {
  let job = getCourseJob(jobId);
  if (
    job.status === 'script_review' &&
    job.proposedPlan &&
    getJobDraftScripts(jobId).length === 0 &&
    !isCourseJobRunnerActive(jobId)
  ) {
    job = saveJob({
      ...job,
      status: 'scripting',
      completedLessons: 0,
      percent: 22,
      currentStep: 'Đang đồng bộ lại kịch bản lời giảng trên đám mây…',
    });
    spawnRunnerForActiveJob(job);
    return job;
  }
  if (
    (job.status === 'planning' || job.status === 'scripting' || job.status === 'voicing') &&
    !isCourseJobRunnerActive(jobId)
  ) {
    spawnRunnerForActiveJob(job);
  }
  return getCourseJob(jobId);
}

/**
 * Explicitly resumes either a stalled job OR retries a failed job from the exact unfinished lecture
 * without losing any already-generated scripts or already-voiced VBee lessons!
 */
export function resumeCourseJob(jobId: string): CourseGenerationJob {
  let job = getCourseJob(jobId);
  if (job.status === 'failed') {
    const drafts = getJobDraftScripts(jobId);
    if (drafts.length > 0 && (job.lessons.length > 0 || job.courseId || job.percent >= 58)) {
      job = saveJob({
        ...job,
        status: 'voicing',
        error: undefined,
        currentStep: `Đang khôi phục lồng tiếng VBee từ Bài ${Math.min(drafts.length, job.lessons.length + 1)}/${drafts.length}…`,
      });
    } else if (job.proposedPlan) {
      job = saveJob({
        ...job,
        status: 'scripting',
        error: undefined,
        currentStep: 'Đang khôi phục biên soạn kịch bản bảng trắng từ bài chưa hoàn tất…',
      });
    } else {
      job = saveJob({
        ...job,
        status: 'planning',
        error: undefined,
        currentStep: 'Đang phân tích lại đề cương PDF…',
      });
    }
    spawnRunnerForActiveJob(job);
    return job;
  }
  return ensureCourseJobRunning(jobId);
}

/**
 * Re-voices all lessons of an existing course job in-place with strict single-format MP3 verification
 * (preserving lesson IDs, LMS links, and published status), fixing any silent/corrupted audio streams.
 */
export function repairCourseJobAudio(jobId: string): CourseGenerationJob {
  let job = getCourseJob(jobId);
  if (isCourseJobRunnerActive(jobId)) return job;
  if (!job.lessons.length) {
    return resumeCourseJob(jobId);
  }
  job = saveJob({
    ...job,
    status: 'voicing',
    repairedUpTo: 0,
    completedLessons: 0,
    percent: 60,
    error: undefined,
    currentStep: `Đang lồng tiếng lại & đồng bộ chuẩn âm thanh MP3 cho ${job.lessons.length} bài giảng…`,
  });
  spawnRunnerForActiveJob(job);
  return job;
}

async function runAudioRepairPhase(jobId: string) {
  let job = getCourseJob(jobId);
  const drafts = getJobDraftScripts(jobId);
  const total = job.lessons.length;
  if (!total) return;

  try {
    let usedFreeFallback = false;
    const startIdx = clamp(job.repairedUpTo ?? 0, 0, total);

    for (let i = startIdx; i < total; i++) {
      const ref = job.lessons[i];
      const draft = drafts[i];
      const num = i + 1;

      let existing: Lesson | null = null;
      try {
        existing = getLesson(ref.lessonId);
      } catch {
        existing = null;
      }

      const script =
        existing?.whiteboard?.boards?.length
          ? existing.whiteboard
          : draft?.script?.boards?.length
            ? draft.script
            : existing
              ? legacyScriptFromSegments(existing.title, existing.segments)
              : null;

      if (!script) continue;

      const basePct = 60 + (i / Math.max(1, total)) * 39;
      const spanPct = 39 / Math.max(1, total);

      const built = await buildInteractiveWhiteboardLesson(script, {
        voiceCode: job.voiceCode,
        onProgress: (done, count) => {
          if (done === 1 || done % 8 === 0 || done === count) {
            job = saveJob({
              ...job,
              percent: Math.round(basePct + spanPct * (done / Math.max(1, count))),
              currentStep: `Đang lồng tiếng lại Bài ${num}/${total} «${ref.title}» (${done}/${count} câu)…`,
            });
          }
        },
      });
      if (built.ttsProvider === 'cloud-vi-free') usedFreeFallback = true;

      if (existing) {
        const oldEnds = existing.boardEnds || [];
        const ends = built.boardEnds;
        const used = new Set<number>();
        const remapped = existing.checkpoints
          .map((cp) => {
            let bi = 0;
            if (oldEnds.length === ends.length && oldEnds.length) {
              let best = Infinity;
              oldEnds.forEach((e, idx) => {
                if (Math.abs(e - cp.at) < best) {
                  best = Math.abs(e - cp.at);
                  bi = idx;
                }
              });
            } else {
              bi = clamp(
                Math.round((cp.at / Math.max(1, existing.duration)) * ends.length) - 1,
                0,
                Math.max(0, ends.length - 1),
              );
            }
            let at = Number(Math.min(built.duration, Math.max(0.5, ends[bi] ?? built.duration)).toFixed(2));
            while (used.has(at) && at > 1) at = Number((at - 0.25).toFixed(2));
            used.add(at);
            const reviewStart = Number(Math.max(0, Math.min(at - 0.2, bi > 0 ? ends[bi - 1] : 0)).toFixed(2));
            return { ...cp, at, reviewStart };
          })
          .sort((a, b) => a.at - b.at);

        forceSaveLessonAudioRepair({
          ...existing,
          duration: built.duration,
          video: built.video,
          segments: built.segments,
          slides: built.slides,
          checkpoints: remapped,
          whiteboard: script,
          stepTimings: built.stepTimings,
          boardEnds: built.boardEnds,
          transcriptRenderedSignature: computeTranscriptSignature(built.segments),
        });
      } else if (draft) {
        const checkpoints = buildCheckpoints(
          draft.checkpoints,
          built.boardEnds,
          built.stepTimings,
          built.duration,
        );
        saveLesson(
          {
            id: ref.lessonId,
            title: draft.title.slice(0, 145),
            description: draft.description.slice(0, 750),
            duration: built.duration,
            video: built.video,
            segments: built.segments,
            slides: built.slides,
            checkpoints,
            published: false,
            updatedAt: new Date().toISOString(),
            revision: 1,
            courseId: job.courseId || undefined,
            chapterTitle: draft.chapterTitle,
            voiceCode: job.voiceCode,
            whiteboard: script,
            stepTimings: built.stepTimings,
            boardEnds: built.boardEnds,
            transcriptRenderedSignature: computeTranscriptSignature(built.segments),
          },
          true,
        );
      }

      const nextLessons = job.lessons.map((l, idx) =>
        idx === i ? { ...l, duration: built.duration } : l,
      );
      job = saveJob({
        ...job,
        lessons: nextLessons,
        repairedUpTo: i + 1,
        completedLessons: i + 1,
        percent: Math.round(60 + ((i + 1) / Math.max(1, total)) * 39),
        ttsEngineNote:
          usedFreeFallback || isVbeeCreditsExhausted()
            ? 'Tài khoản API VBee hiện đã hết hạn mức ký tự (Insufficient credits) — hệ thống đã tự động chuyển sang giọng đọc tiếng Việt đám mây miễn phí để đảm bảo 100% bài học đều có tiếng rõ ràng.'
            : undefined,
        currentStep: `Đã lồng tiếng lại hoàn chỉnh ${i + 1}/${total} bài («${ref.title}»)…`,
      });
      await flushDatabaseCloudSyncNow().catch(() => {});
    }

    job = saveJob({
      ...job,
      status: 'completed',
      repairedUpTo: undefined,
      completedLessons: total,
      percent: 100,
      ttsEngineNote:
        usedFreeFallback || isVbeeCreditsExhausted()
          ? 'Tài khoản API VBee hiện đã hết hạn mức ký tự (Insufficient credits) — hệ thống đã tự động dùng giọng đọc tiếng Việt đám mây miễn phí cho toàn bộ bài giảng.'
          : undefined,
      currentStep: `Đã hoàn tất lồng tiếng đồng bộ 100% cho toàn bộ ${total} bài giảng bảng trắng!`,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể lồng tiếng lại bài giảng.';
    saveJob({ ...job, status: 'failed', currentStep: `Gặp lỗi: ${msg}`, error: msg });
    await flushDatabaseCloudSyncNow().catch(() => {});
  }
}

async function runPlanningPhase(
  jobId: string,
  ctx: {
    syllabusText: string;
    customTitle?: string;
    courseCode?: string;
    extraNotes?: string;
    autoApprove: boolean;
  },
) {
  let job = getCourseJob(jobId);
  try {
    const planInstruction = `Bạn là kiến trúc sư chương trình đào tạo đại học xuất sắc.
Từ đề cương môn học (syllabus) được tải lên, hãy chia nhỏ khoá học thành danh sách các Chương (chapters) và Bài giảng (lessons) bằng tiếng Việt để giảng viên duyệt.
NGUYÊN TẮC CHIA NHỎ:
- Mỗi bài giảng là MỘT chủ đề gọn (dạy trong 10–15 phút trên bảng trắng tương tác: lý thuyết chi tiết trước, sau đó 2–3 ví dụ minh hoạ).
- ${
      job.targetLessonCount
        ? `Tổng số bài giảng trên toàn khoá BẮT BUỘC ĐÚNG BẰNG ${job.targetLessonCount} bài.`
        : `Hãy chia thành khoảng ${MIN_SUGGESTED_LESSONS} đến ${MAX_LESSONS} bài giảng tuỳ độ rộng của môn học (4–8 chương, mỗi chương 3–5 bài).`
    }
- Mỗi bài cần tiêu đề rõ nghĩa, tóm tắt 1–2 câu, và 3–5 từ khoá kiến thức (keyTopics).`;

    const planRes = await callGeminiCarbonJson<CourseBlueprint>(
      planInstruction,
      {
        customTitle: ctx.customTitle || null,
        extraNotes: ctx.extraNotes || null,
        targetLessonCount: job.targetLessonCount,
        syllabus: ctx.syllabusText.slice(0, 80_000),
      },
      blueprintSchema,
      150_000,
    );

    let blueprint: CourseBlueprint;
    if (planRes && planRes.output?.chapters?.some((c) => c.lessons?.length)) {
      blueprint = normalizeBlueprint(planRes.output, ctx.customTitle);
      job.activeModel = planRes.modelUsed;
    } else {
      blueprint = buildFallbackBlueprint(ctx.syllabusText, job.targetLessonCount, ctx.customTitle);
      if (!process.env.GEMINI_API_KEY || process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN === '1') {
        job.activeModel = 'local-structured';
      }
    }

    if (ctx.customTitle?.trim()) blueprint.title = ctx.customTitle.trim();
    if (ctx.courseCode?.trim()) {
      blueprint.code = ctx.courseCode.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || blueprint.code;
    }

    const countLectures = () => blueprint.chapters.reduce((s, c) => s + c.lessons.length, 0);
    if (job.targetLessonCount && countLectures() > job.targetLessonCount) {
      let rem = job.targetLessonCount;
      blueprint.chapters = blueprint.chapters
        .map((c) => {
          const take = c.lessons.slice(0, rem);
          rem -= take.length;
          return { ...c, lessons: take };
        })
        .filter((c) => c.lessons.length > 0);
    } else if (!job.targetLessonCount && countLectures() > MAX_LESSONS) {
      let rem = MAX_LESSONS;
      blueprint.chapters = blueprint.chapters
        .map((c) => {
          const take = c.lessons.slice(0, rem);
          rem -= take.length;
          return { ...c, lessons: take };
        })
        .filter((c) => c.lessons.length > 0);
    }
    if (job.targetLessonCount && countLectures() < job.targetLessonCount) {
      const extra = buildFallbackBlueprint(
        ctx.syllabusText,
        job.targetLessonCount - countLectures(),
        blueprint.title,
      );
      blueprint.chapters[blueprint.chapters.length - 1].lessons.push(
        ...extra.chapters.flatMap((c) => c.lessons),
      );
    }

    const totalSuggested = countLectures();
    const runAuto = Boolean(ctx.autoApprove || job.autonomous);
    job = saveJob({
      ...job,
      status: runAuto ? 'scripting' : 'plan_review',
      proposedPlan: blueprint,
      courseTitle: blueprint.title,
      chapterCount: blueprint.chapters.length,
      totalLessons: totalSuggested,
      percent: runAuto ? 18 : 15,
      currentStep: runAuto
        ? `Autonomous · Đã lập cấu trúc ${totalSuggested} bài, đang tự động soạn lời giảng & hình vẽ…`
        : `Đã đề xuất ${blueprint.chapters.length} chương (${totalSuggested} bài).`,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});

    if (runAuto) {
      await runScriptingPhase(jobId, true);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể phân tích đề cương PDF.';
    saveJob({ ...job, status: 'failed', currentStep: `Gặp lỗi: ${msg}`, error: msg });
  }
}

/**
 * GATE 1 APPROVAL -> GATE 2 START:
 * Teacher approves the Chapters & Lectures structure -> Gemini Carbon generates ALL whiteboard scripts & transcripts
 * (WITHOUT calling VBee yet!) and pauses at `script_review` so the teacher can review/edit the transcripts!
 */
export function approveCoursePlanJob(
  jobId: string,
  input: {
    plan?: unknown;
    voiceCode?: string;
  } = {},
): CourseGenerationJob {
  const job = getCourseJob(jobId);
  if (job.status !== 'plan_review' && job.status !== 'failed') {
    throw new AppError('Đề cương này đang được xử lý hoặc đã chuyển sang bước tiếp theo.', 409);
  }

  const nextPlan = input.plan
    ? normalizeBlueprint(input.plan, job.courseTitle)
    : job.proposedPlan;
  if (!nextPlan) throw new AppError('Không tìm thấy đề cương để duyệt.', 400);

  const activeChapters = nextPlan.chapters
    .map((ch) => ({
      ...ch,
      lessons: ch.lessons.filter((l) => l.included !== false),
    }))
    .filter((ch) => ch.lessons.length > 0);

  const selectedCount = activeChapters.reduce((s, c) => s + c.lessons.length, 0);
  if (selectedCount < 1) {
    throw new AppError('Vui lòng chọn ít nhất 1 bài giảng để Gemini Carbon viết kịch bản.', 400);
  }

  const updated = saveJob({
    ...job,
    status: 'scripting',
    voiceCode: input.voiceCode?.trim() || job.voiceCode,
    proposedPlan: { ...nextPlan, chapters: activeChapters },
    courseTitle: nextPlan.title,
    chapterCount: activeChapters.length,
    totalLessons: selectedCount,
    completedLessons: 0,
    percent: 20,
    error: undefined,
    currentStep: `Đang soạn lời giảng cho ${selectedCount} bài…`,
  });

  const runner = runScriptingPhase(jobId, false).finally(() => activeRunners.delete(jobId));
  activeRunners.set(jobId, runner);
  return updated;
}

async function runScriptingPhase(jobId: string, autoVoiceAfter: boolean) {
  let job = getCourseJob(jobId);
  const blueprint = job.proposedPlan;
  if (!blueprint) return;

  try {
    const { syllabusText } = getJobSource(jobId);
    const activeChapters = blueprint.chapters
      .map((c) => ({ ...c, lessons: c.lessons.filter((l) => l.included !== false) }))
      .filter((c) => c.lessons.length > 0);

    const flatQueue: Array<{ cIdx: number; chapterTitle: string; lessonPlan: ProposedLecture; globalIdx: number }> = [];
    activeChapters.forEach((chap, cIdx) => {
      chap.lessons.forEach((lessonPlan) => {
        flatQueue.push({
          cIdx,
          chapterTitle: chap.title,
          lessonPlan,
          globalIdx: flatQueue.length,
        });
      });
    });

    const totalLessons = flatQueue.length;
    const allTitles = flatQueue.map((item) => item.lessonPlan.title);

    // Resume seamlessly from any already-authored lecture drafts saved before a serverless pause!
    const existingByLectureId = new Map<string, AuthoredLectureDraft>();
    for (const d of getJobDraftScripts(jobId)) {
      if (d?.lectureId && d.script?.boards?.length) {
        existingByLectureId.set(d.lectureId, d);
      }
    }

    const orderedDrafts: Array<AuthoredLectureDraft | undefined> = flatQueue.map((item) =>
      existingByLectureId.get(item.lessonPlan.id),
    );
    let completedCount = orderedDrafts.filter(Boolean).length;

    let nextCursor = 0;
    const scriptConcurrency = Math.min(2, Math.max(1, totalLessons));

    await Promise.all(
      Array.from({ length: scriptConcurrency }, async () => {
        while (nextCursor < flatQueue.length) {
          const qIdx = nextCursor++;
          if (orderedDrafts[qIdx]) continue;
          const item = flatQueue[qIdx];
          const num = qIdx + 1;

          job = saveJob({
            ...job,
            completedLessons: completedCount,
            percent: Math.round(20 + (completedCount / Math.max(1, totalLessons)) * 38),
            currentStep: `Đang soạn bài ${num}/${totalLessons}: «${item.lessonPlan.title}»…`,
          });

          const authored =
            (await authorLessonScript(
              blueprint.title,
              item.chapterTitle,
              item.lessonPlan,
              syllabusText,
              { prev: allTitles[qIdx - 1], next: allTitles[qIdx + 1] },
              (m) => {
                job.activeModel = m;
              },
            )) || fallbackScript(blueprint.title, item.chapterTitle, item.lessonPlan);

          const flatNarrations = authored.script.boards.flatMap((b) => b.steps.map((s) => s.narration));
          if (
            flatNarrations.length &&
            !customVoiceBilingual() &&
            process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN !== '1'
          ) {
            const vietnamized = await pronunciationForVBeeBatch(flatNarrations).catch(() => flatNarrations);
            let cursor = 0;
            for (const b of authored.script.boards) {
              for (const st of b.steps) {
                st.narration = vietnamized[cursor++] || st.narration;
              }
            }
          }

          orderedDrafts[qIdx] = {
            lectureId: item.lessonPlan.id,
            chapterIndex: item.cIdx,
            chapterTitle: item.chapterTitle,
            title: item.lessonPlan.title,
            description: authored.description,
            script: authored.script,
            checkpoints: authored.checkpoints.length
              ? authored.checkpoints
              : fallbackScript(blueprint.title, item.chapterTitle, item.lessonPlan).checkpoints,
          };
          completedCount++;
          saveJobDraftScripts(
            jobId,
            orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d)),
          );
          job = saveJob({
            ...job,
            completedLessons: completedCount,
            percent: Math.round(20 + (completedCount / Math.max(1, totalLessons)) * 38),
            currentStep: `Bước 2/3 · Đã xong kịch bản ${completedCount}/${totalLessons} bài («${item.lessonPlan.title}»)…`,
          });
        }
      }),
    );

    const drafts = orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d));
    saveJobDraftScripts(jobId, drafts);

    const runAutoVoice = Boolean(autoVoiceAfter || job.autonomous);
    job = saveJob({
      ...job,
      status: runAutoVoice ? 'voicing' : 'script_review',
      completedLessons: runAutoVoice ? 0 : drafts.length,
      percent: runAutoVoice ? 60 : 58,
      currentStep: runAutoVoice
        ? `Autonomous · Đã soạn xong ${drafts.length} bài, đang tự động lồng tiếng & dựng video…`
        : `Đã soạn xong lời giảng cho ${drafts.length} bài.`,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});

    if (!runAutoVoice) {
      const notif = {
        title: `Lời giảng «${blueprint.title}» đã sẵn sàng duyệt`,
        body: `Đã soạn xong lời giảng & bảng trắng cho ${drafts.length} bài.`,
        href: `/teacher/ai-course?job=${job.id}`,
        kind: 'scripts_ready',
      };
      if (job.ownerId && job.ownerId !== 'teacher:broadcast') {
        createNotification({ userId: job.ownerId, ...notif });
      }
      createNotification({ userId: 'teacher:broadcast', ...notif });
    }

    if (runAutoVoice) {
      await runVoicingPhase(jobId);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể biên soạn kịch bản bài giảng.';
    saveJob({ ...job, status: 'failed', currentStep: `Gặp lỗi: ${msg}`, error: msg });
  }
}

/**
 * GATE 2 APPROVAL -> GATE 3 START:
 * Teacher approves (or edits) the generated transcripts/scripts -> System runs VBee TTS voiceover
 * + Cloudflare R2 upload + Interactive 60fps Whiteboard assembly!
 */
export function approveCourseScriptsJob(
  jobId: string,
  input: {
    draftScripts?: unknown;
    voiceCode?: string;
  } = {},
): CourseGenerationJob {
  const job = getCourseJob(jobId);
  if (job.status !== 'script_review' && job.status !== 'failed') {
    throw new AppError('Kịch bản đang được xử lý hoặc chưa sẵn sàng duyệt.', 409);
  }

  let drafts = getJobDraftScripts(jobId);
  if (Array.isArray(input.draftScripts) && input.draftScripts.length > 0) {
    drafts = input.draftScripts.map((raw, idx) => {
      const o = (raw || {}) as Record<string, unknown>;
      const prev = drafts[idx];
      const boards = sanitizeBoards((o.script as { boards?: unknown })?.boards);
      return {
        lectureId: String(o.lectureId || prev?.lectureId || `lec-${idx + 1}`),
        chapterIndex: Number.isInteger(o.chapterIndex) ? (o.chapterIndex as number) : (prev?.chapterIndex ?? 0),
        chapterTitle: cleanText(o.chapterTitle, 140) || prev?.chapterTitle || 'Chương 1',
        title: cleanText(o.title, 145) || prev?.title || `Bài ${idx + 1}`,
        description: cleanText(o.description, 750) || prev?.description || '',
        script: boards.length ? { boards } : prev?.script || { boards: [] },
        checkpoints: Array.isArray(o.checkpoints)
          ? (o.checkpoints as RawAuthoredCheckpoint[])
          : prev?.checkpoints || [],
      };
    });
    saveJobDraftScripts(jobId, drafts);
  }

  if (!drafts.length) {
    throw new AppError('Không tìm thấy kịch bản bài giảng để lồng tiếng.', 400);
  }

  const updated = saveJob({
    ...job,
    status: 'voicing',
    voiceCode: input.voiceCode?.trim() || job.voiceCode,
    totalLessons: drafts.length,
    completedLessons: 0,
    lessons: [],
    percent: 60,
    error: undefined,
    currentStep: `Bước 3/3 · Đã duyệt lời giảng! Đang lồng tiếng VBee & dựng bảng trắng tương tác 60fps cho ${drafts.length} bài…`,
  });

  const runner = runVoicingPhase(jobId).finally(() => activeRunners.delete(jobId));
  activeRunners.set(jobId, runner);
  return updated;
}

async function runVoicingPhase(jobId: string) {
  let job = getCourseJob(jobId);
  const blueprint = job.proposedPlan;
  const drafts = getJobDraftScripts(jobId);
  if (!blueprint || !drafts.length) return;

  try {
    const cleanCode =
      (blueprint.code || 'AICourse').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'AICourse';
    const runTag = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${job.id.slice(0, 4)}`;
    const courseId = job.courseId || `course-v1:SoDiTEC+${cleanCode}+${runTag}`;

    // Preserve any lessons already voiced before a serverless pause so re-entry resumes seamlessly!
    const resolvedLessons: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft } | null> =
      drafts.map((draft, idx) => {
        const candidate = job.lessons[idx];
        if (!candidate?.lessonId) return null;
        try {
          const existingLesson = getLesson(candidate.lessonId);
          return { ref: candidate, lesson: existingLesson, draft };
        } catch {
          return null;
        }
      });

    let completed = resolvedLessons.filter(Boolean).length;
    job = saveJob({
      ...job,
      status: 'voicing',
      courseId,
      totalLessons: drafts.length,
      completedLessons: completed,
      lessons: resolvedLessons.filter((x): x is NonNullable<typeof x> => x !== null).map((x) => x.ref),
    });

    const buildCourseSnapshot = (
      items: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft }>,
    ): LMSCourse => {
      const sectionsByChapter = new Map<string, CourseSection>();
      for (const { lesson, draft } of items) {
        let section = sectionsByChapter.get(draft.chapterTitle);
        if (!section) {
          section = {
            id: `sec-${randomUUID().slice(0, 8)}`,
            title: draft.chapterTitle,
            hideFromLearners: false,
            subsections: [],
          };
          sectionsByChapter.set(draft.chapterTitle, section);
        }
        section.subsections.push({
          id: `sub-${randomUUID().slice(0, 8)}`,
          title: lesson.title,
          gradingCategory: 'hw',
          hideFromLearners: false,
          assessmentVisibility: 'always',
          units: [
            {
              id: `unit-${randomUUID().slice(0, 8)}`,
              title: lesson.title,
              published: false,
              hideFromLearners: false,
              restrictedGroupIds: [],
              components: [
                {
                  id: `comp-rf-${randomUUID().slice(0, 8)}`,
                  type: 'roleflip',
                  title: `Bảng trắng tương tác & Đối thoại cùng Fein: ${lesson.title}`,
                  roleflipLessonId: lesson.id,
                },
                {
                  id: `comp-html-${randomUUID().slice(0, 8)}`,
                  type: 'html',
                  title: 'Đề cương các bảng trong bài',
                  html: `<p>${lesson.description}</p><ul>${draft.script.boards
                    .map(
                      (b) =>
                        `<li><strong>${b.kind === 'example' ? 'Ví dụ' : b.kind === 'summary' ? 'Tóm tắt' : 'Lý thuyết'}:</strong> ${b.title}</li>`,
                    )
                    .join('')}</ul>`,
                },
              ],
            },
          ],
        });
      }
      const sections = Array.from(sectionsByChapter.values());
      const tpl = structuredClone(SEED_COURSES[0]);
      return {
        ...tpl,
        id: courseId,
        org: 'SoDiTEC',
        number: cleanCode,
        run: runTag,
        title: blueprint.title,
        shortDescription: blueprint.shortDescription,
        overviewHtml: `<section><h2>${blueprint.title}</h2><p>${blueprint.shortDescription}</p><p>Khoá học gồm ${sections.length} chương · ${drafts.length} bài giảng bảng trắng tương tác cùng trợ lý Fein.</p></section>`,
        bannerUrl: '',
        pacing: 'self',
        invitationOnly: false,
        published: false,
        textbooks: [],
        handoutsHtml: '',
        uploadedFiles: [],
        cohorts: [],
        contentGroups: [],
        updates: [
          {
            id: `upd-${randomUUID().slice(0, 6)}`,
            date: new Date().toISOString().slice(0, 10),
            title: 'Khoá học bảng trắng tương tác đã hoàn tất lồng tiếng',
            html: '<p>Mỗi bài giảng gồm phần lý thuyết trên bảng trắng tương tác, ví dụ từng bước và điểm dừng đối thoại cùng Fein.</p>',
          },
        ],
        sections,
      };
    };

    for (let i = 0; i < drafts.length; i++) {
      if (resolvedLessons[i]) continue;

      const draft = drafts[i];
      const num = i + 1;
      const basePct = 60 + (completed / Math.max(1, drafts.length)) * 38;
      const spanPct = 38 / Math.max(1, drafts.length);

      job = saveJob({
        ...job,
        percent: Math.round(basePct),
        currentStep: `Đang lồng tiếng bài ${num}/${drafts.length} «${draft.title}»…`,
      });

      const built = await buildInteractiveWhiteboardLesson(draft.script, {
        voiceCode: job.voiceCode,
        onProgress: (done, total) => {
          if (done === 1 || done % 6 === 0 || done === total) {
            job = saveJob({
              ...job,
              percent: Math.round(basePct + spanPct * (done / Math.max(1, total))),
              currentStep: `Đang lồng tiếng bài ${num}/${drafts.length} «${draft.title}» (${done}/${total} câu)…`,
            });
          }
        },
      });

      const checkpoints = buildCheckpoints(
        draft.checkpoints,
        built.boardEnds,
        built.stepTimings,
        built.duration,
      );

      const lessonId = `ai-${cleanCode.toLowerCase()}-${num}-${randomUUID().slice(0, 6)}`;
      const lesson: Lesson = {
        id: lessonId,
        title: draft.title.slice(0, 145),
        description: draft.description.slice(0, 750),
        duration: built.duration,
        video: built.video,
        segments: built.segments,
        slides: built.slides,
        checkpoints,
        published: false,
        updatedAt: new Date().toISOString(),
        revision: 1,
        courseId,
        chapterTitle: draft.chapterTitle,
        voiceCode: job.voiceCode,
        whiteboard: draft.script,
        stepTimings: built.stepTimings,
        boardEnds: built.boardEnds,
        transcriptRenderedSignature: computeTranscriptSignature(built.segments),
      };
      saveLesson(lesson, true);

      const ref: CourseJobLessonRef = {
        lessonId,
        chapterIndex: draft.chapterIndex,
        chapterTitle: draft.chapterTitle,
        title: lesson.title,
        duration: lesson.duration,
        checkpointCount: checkpoints.length,
        boardCount: draft.script.boards.length,
      };
      resolvedLessons[i] = { ref, lesson, draft };
      completed = resolvedLessons.filter(Boolean).length;

      const currentItems = resolvedLessons.filter((x): x is NonNullable<typeof x> => x !== null);
      job = saveJob({
        ...job,
        completedLessons: completed,
        percent: Math.round(60 + (completed / Math.max(1, drafts.length)) * 38),
        lessons: currentItems.map((x) => x.ref),
        ttsEngineNote:
          built.ttsProvider === 'cloud-vi-free' || isVbeeCreditsExhausted()
            ? 'Tài khoản API VBee hiện đã hết hạn mức ký tự (Insufficient credits) — hệ thống đã tự động dùng giọng đọc tiếng Việt đám mây miễn phí để mọi bài giảng đều có tiếng đầy đủ.'
            : job.ttsEngineNote,
        currentStep: `Bước 3/3 · Đã hoàn tất lồng tiếng ${completed}/${drafts.length} bài («${lesson.title}»)…`,
      });
      await flushDatabaseCloudSyncNow().catch(() => {});
    }

    const allItems = resolvedLessons.filter((x): x is NonNullable<typeof x> => x !== null);
    const course = buildCourseSnapshot(allItems);
    saveLMSCourse(course);

    job = saveJob({
      ...job,
      status: 'completed',
      completedLessons: allItems.length,
      lessons: allItems.map((x) => x.ref),
      chapterCount: course.sections.length,
      percent: 100,
      currentStep: `Đã hoàn tất ${drafts.length} bài giảng.`,
    });
    if (job.autoPublish) {
      try {
        publishGeneratedCourseJob(jobId);
        job = saveJob({
          ...job,
          currentStep: `Đã tự động hoàn tất và xuất bản ${drafts.length} bài giảng (vẫn có thể chỉnh sửa mọi nội dung).`,
        });
      } catch {
        // Leave in completed state if manual review is needed
      }
    }
    await flushDatabaseCloudSyncNow().catch(() => {});

    const notif = {
      title: `Khoá học «${blueprint.title}» đã hoàn tất`,
      body: `Đã hoàn tất ${drafts.length} bài giảng (${course.sections.length} chương).`,
      href: `/teacher/ai-course?job=${job.id}`,
      kind: 'course_ready',
    };
    if (job.ownerId && job.ownerId !== 'teacher:broadcast') {
      createNotification({ userId: job.ownerId, ...notif });
    }
    createNotification({ userId: 'teacher:broadcast', ...notif });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể hoàn tất lồng tiếng bài giảng.';
    saveJob({ ...job, status: 'failed', currentStep: `Gặp lỗi: ${msg}`, error: msg });
    await flushDatabaseCloudSyncNow().catch(() => {});
  }
}

// ---------------------------------------------------------------- Selective Post-Voicing Regeneration
function legacyScriptFromSegments(title: string, segments: Segment[]): WhiteboardScript {
  const boards: WhiteboardBoard[] = [];
  for (let i = 0; i < segments.length; i += 6) {
    boards.push({
      kind: 'theory',
      layout: 'notes',
      title: boards.length ? `${title} (${boards.length + 1})` : title,
      steps: segments.slice(i, i + 6).map((s) => {
        const first = s.text.split(/(?<=[.!?])\s+/)[0] || s.text;
        return {
          narration: s.text,
          action: { type: 'write' as const, text: first.slice(0, 60), style: 'bullet' as const },
        };
      }),
    });
  }
  return { boards };
}

export async function regenerateLessonVideoFromTranscript(input: {
  lessonId: string;
  segments?: Segment[];
  whiteboard?: WhiteboardScript;
  allowPublished?: boolean;
  title?: string;
  description?: string;
  checkpoints?: Checkpoint[];
  voiceCode?: string;
  ownerId?: string;
}): Promise<Lesson> {
  const existing = getLesson(input.lessonId);
  if (existing.published && !input.allowPublished) {
    throw new AppError('Bài học đã xuất bản. Hãy tạo bản sao để chỉnh sửa.', 409);
  }
  const customBoards = input.whiteboard?.boards?.length ? sanitizeBoards(input.whiteboard.boards) : [];
  if (!customBoards.length && (!input.segments || !input.segments.length)) {
    throw new AppError('Cần ít nhất một đoạn lời giảng để cập nhật bài giảng.', 400);
  }

  const title = input.title?.trim() || existing.title;
  const voice = input.voiceCode?.trim() || existing.voiceCode || vbeeVoiceCode();
  const old = existing.whiteboard;
  const oldCount = old ? old.boards.reduce((s, b) => s + b.steps.length, 0) : 0;

  let script: WhiteboardScript;
  if (customBoards.length > 0) {
    script = { boards: customBoards };
  } else if (old && input.segments && oldCount === input.segments.length) {
    const segs = input.segments;
    let idx = 0;
    script = {
      boards: old.boards.map((b) => ({
        ...b,
        steps: b.steps.map((s) => ({
          ...s,
          narration: segs[idx++].text.trim(),
        })),
      })),
    };
  } else {
    script = legacyScriptFromSegments(title, input.segments || existing.segments);
  }

  const oldEnds = existing.boardEnds || [];
  const sourceCps = input.checkpoints ?? existing.checkpoints;

  const built = await buildInteractiveWhiteboardLesson(script, { voiceCode: voice });
  const ends = built.boardEnds;
  const used = new Set<number>();
  const remapped = sourceCps
    .map((cp) => {
      let bi = 0;
      if (oldEnds.length === ends.length && oldEnds.length) {
        let best = Infinity;
        oldEnds.forEach((e, i) => {
          if (Math.abs(e - cp.at) < best) {
            best = Math.abs(e - cp.at);
            bi = i;
          }
        });
      } else {
        bi = clamp(
          Math.round((cp.at / Math.max(1, existing.duration)) * ends.length) - 1,
          0,
          Math.max(0, ends.length - 1),
        );
      }
      let at = Number(Math.min(built.duration, Math.max(0.5, ends[bi] ?? built.duration)).toFixed(2));
      while (used.has(at) && at > 1) at = Number((at - 0.25).toFixed(2));
      used.add(at);
      const reviewStart = Number(Math.max(0, Math.min(at - 0.2, bi > 0 ? ends[bi - 1] : 0)).toFixed(2));
      return { ...cp, at, reviewStart };
    })
    .sort((a, b) => a.at - b.at);

  const nextLessonPayload: Lesson = {
    ...existing,
    title,
    description: input.description !== undefined ? input.description.trim() : existing.description,
    duration: built.duration,
    video: built.video,
    segments: built.segments,
    slides: built.slides,
    checkpoints: remapped,
    voiceCode: voice,
    whiteboard: script,
    stepTimings: built.stepTimings,
    boardEnds: built.boardEnds,
    transcriptRenderedSignature: computeTranscriptSignature(built.segments),
  };
  const updated = existing.published
    ? forceSaveLessonAudioRepair(nextLessonPayload)
    : forceUpdateDraftLesson(nextLessonPayload);

  const notif = {
    title: `Đã cập nhật giọng đọc & bảng trắng cho «${updated.title}»`,
    body: 'Kịch bản, hình vẽ bảng trắng và giọng đọc đã được đồng bộ hoàn tất.',
    href: `/teacher/edit/${updated.id}`,
    kind: 'video_regenerated',
  };
  if (input.ownerId && input.ownerId !== 'teacher:broadcast') {
    createNotification({ userId: input.ownerId, ...notif });
  }
  createNotification({ userId: 'teacher:broadcast', ...notif });
  return updated;
}

export function publishGeneratedCourseJob(jobId: string): {
  course: LMSCourse;
  publishedLessons: Lesson[];
} {
  const job = getCourseJob(jobId);
  if (job.status !== 'completed' || !job.courseId) {
    throw new AppError('Khoá học vẫn đang được tạo hoặc chưa sẵn sàng để xuất bản.', 409);
  }
  const lessons = job.lessons.map((r) => getLesson(r.lessonId));
  for (const l of lessons) {
    if (
      l.transcriptRenderedSignature &&
      computeTranscriptSignature(l.segments) !== l.transcriptRenderedSignature
    ) {
      throw new AppError(
        `Bài «${l.title}» đã chỉnh sửa lời giảng nhưng chưa cập nhật lại giọng đọc bảng trắng. Vui lòng cập nhật trước khi xuất bản.`,
        409,
      );
    }
  }
  const publishedLessons = lessons.map((l) => {
    if (l.published) return l;
    const saved = saveLesson({ ...l, published: true }, false);
    if (vbeeSpeaking()) {
      for (const cp of saved.checkpoints) {
        if (cp.prompt.trim()) void prepareQuestionAudio(cp.prompt).catch(() => {});
      }
    }
    return saved;
  });

  const course = getLMSCourse(job.courseId);
  const next: LMSCourse = {
    ...course,
    published: true,
    sections: course.sections.map((sec) => ({
      ...sec,
      subsections: sec.subsections.map((sub) => ({
        ...sub,
        units: sub.units.map((u) => ({ ...u, published: true })),
      })),
    })),
  };
  saveLMSCourse(next);
  return { course: next, publishedLessons };
}
