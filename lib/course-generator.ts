import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isLessonCountRange, MAX_COURSE_LESSONS, type LessonCountRange } from './course-lesson-count';
import { CloudSnapshotError, databaseCloudSyncEnabled, flushDatabaseCloudSyncNow, scheduleDatabaseCloudSync } from './db-cloud-sync';
import { CloudMediaUploadError } from './cloud-storage';
import { SEED_COURSES } from './lms-seed';
import { getLMSCourse, saveLMSCourse } from './lms-store';
import type { CourseSection, LMSCourse } from './lms-types';
import { AppError, db, forceSaveLessonAudioRepair, forceUpdateDraftLesson, getLesson, saveLesson, secret, transaction } from './store';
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
import { customVoiceBilingual } from './vbee';
import {
  buildInteractiveWhiteboardLesson,
  CourseLectureDurationError,
  isCourseLectureDuration,
} from './whiteboard-video';
import { DEFAULT_FEIN_VOICE_ID } from './fein-voice-profiles';
import { FeinGpuTtsError, feinGpuConcurrency, holdGpuForCourseQueue } from './fein-gpu-tts';
import { courseTasksEnabled } from './course-tasks';
import { CourseCoverError, courseCoverEnabled, generateCourseCover } from './course-cover';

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
  choiceExplanations?: string[];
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
  draftIndex?: number;
}

export type LessonProgressStage =
  | 'queued'
  | 'scripting'
  | 'script_ready'
  | 'voicing'
  | 'done'
  | 'failed';

export interface LessonProgressItem {
  lectureId: string;
  index: number;
  chapterIndex: number;
  chapterTitle: string;
  title: string;
  stage: LessonProgressStage;
  doneSteps: number;
  totalSteps: number;
  startedAt?: number;
  finishedAt?: number;
  durationSec?: number;
  error?: string;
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
  lessonCountRange?: LessonCountRange;
  autonomous?: boolean;
  autoPublish?: boolean;
  proposedPlan?: CourseBlueprint;
  courseId: string | null;
  courseTitle: string;
  requestedCourseCode?: string;
  chapterCount: number;
  totalLessons: number;
  completedLessons: number;
  percent: number;
  currentStep: string;
  lessons: CourseJobLessonRef[];
  lessonProgress?: Record<string, LessonProgressItem>;
  voicingStartedAt?: number;
  repairedUpTo?: number;
  ttsEngineNote?: string;
  coverError?: string;
  retiredAudioUrls?: string[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

let jobsInitialized = false;
const activeRunners = new Map<string, Promise<void>>();

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function cleanText(v: unknown, max: number) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function escapeCourseHtml(text: string): string {
  return text.replace(/[&<>]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]!);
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

export function deleteCourseJob(id: string): { deleted: boolean; jobId: string } {
  const d = jobsDb();
  activeRunners.delete(id);
  const res = d.prepare('DELETE FROM course_jobs WHERE id = ?').run(id);
  d.prepare('DELETE FROM course_job_sources WHERE job_id = ?').run(id);
  scheduleDatabaseCloudSync();
  return { deleted: res.changes > 0, jobId: id };
}

export function listCourseJobs(limit = 20): CourseGenerationJob[] {
  const jobs = (
    jobsDb()
      .prepare('SELECT data FROM course_jobs ORDER BY created_at DESC LIMIT ?')
      .all(Math.min(50, Math.max(1, limit))) as Array<{ data: string }>
  ).map((r) => JSON.parse(r.data) as CourseGenerationJob);

  if (!courseTasksEnabled() && process.env.ROLEFLIP_DISABLE_AUTO_RESUME !== '1') {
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
const COURSE_FLASH_MODELS = [
  'gemini-3.5-flash-lite',
] as const;

type JsonSchema = Record<string, unknown>;

const GEMINI_REQUEST_RETRIES = 5;
let geminiKeyCursor = 0;

type GeminiThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

function getGeminiApiKeys(): string[] {
  const pool = [
    ...(process.env.GEMINI_API_KEYS || '').split(/[\s,;]+/),
    process.env.GEMINI_API_KEY || '',
  ]
    .map((k) => k.trim())
    .filter(Boolean);
  return Array.from(new Set(pool));
}

function getScriptThinkingLevel(): GeminiThinkingLevel {
  const raw = (process.env.GEMINI_SCRIPT_THINKING_LEVEL || 'HIGH').trim().toUpperCase();
  if (raw === 'MINIMAL' || raw === 'LOW' || raw === 'MEDIUM' || raw === 'HIGH') return raw;
  return 'HIGH';
}

async function callGeminiCarbonJson<T>(
  instruction: string,
  payload: unknown,
  schema: JsonSchema,
  timeoutMs = 75_000,
  maxOutputTokens = 8192,
  thinkingLevel: GeminiThinkingLevel = 'HIGH',
): Promise<{ output: T; modelUsed: string } | null> {
  const keys = getGeminiApiKeys();
  if (!keys.length || process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN === '1') return null;
  const rawPrimary = (process.env.GEMINI_SYLLABUS_MODEL || COURSE_FLASH_MODELS[0]).trim();
  const primary = /^gemini-4-(?:carbon|neon|argon)$/.test(rawPrimary)
    ? COURSE_FLASH_MODELS[0]
    : rawPrimary;
  const candidates = Array.from(new Set([primary, ...COURSE_FLASH_MODELS]));
  let lastFailure = 'unknown';

  for (const model of candidates) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(model)) continue;
    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      maxOutputTokens,
      thinkingConfig: { thinkingLevel },
    };

    const startKeyIdx = geminiKeyCursor++ % keys.length;
    const badKeyIndices = new Set<number>();
    let activeKeyIdx = startKeyIdx;
    let rotatedImmediately = false;

    for (let attempt = 0; attempt <= GEMINI_REQUEST_RETRIES; attempt++) {
      if (attempt > 0 && !rotatedImmediately) {
        const delayMs = Math.min(20_000, 2_500 * Math.pow(1.5, attempt - 1));
        console.warn('[RoleFlip course authoring] Retrying Gemini request', {
          model,
          attempt,
          maxRetries: GEMINI_REQUEST_RETRIES,
          delayMs: Math.round(delayMs),
          lastFailure,
        });
        await new Promise((r) => setTimeout(r, delayMs));
      }
      rotatedImmediately = false;

      const key = keys[activeKeyIdx];
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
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

        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          lastFailure = `HTTP ${res.status}`;
          console.warn('[RoleFlip course authoring]', { model, attempt, status: res.status, keySlot: activeKeyIdx + 1, keyCount: keys.length });
          if (res.status === 402) throw new AppError('Gemini đã hết hạn mức của dự án (HTTP 402). Hãy thử lại sau khi hạn mức được khôi phục.', 503);
          if (res.status === 401 || res.status === 403) {
            badKeyIndices.add(activeKeyIdx);
            if (badKeyIndices.size < keys.length) {
              for (let offset = 1; offset < keys.length; offset++) {
                const candidateIdx = (activeKeyIdx + offset) % keys.length;
                if (!badKeyIndices.has(candidateIdx)) {
                  activeKeyIdx = candidateIdx;
                  rotatedImmediately = true;
                  break;
                }
              }
              continue;
            }
            throw new AppError('Gemini từ chối thông tin xác thực của dự án.', 503);
          }
          // Non-retryable model/client errors: move to next candidate model immediately
          if (res.status === 400 || res.status === 404) break;
          if (res.status === 429 && keys.length > 1) {
            for (let offset = 1; offset < keys.length; offset++) {
              const candidateIdx = (activeKeyIdx + offset) % keys.length;
              if (!badKeyIndices.has(candidateIdx)) {
                activeKeyIdx = candidateIdx;
                rotatedImmediately = true;
                break;
              }
            }
            if (rotatedImmediately) continue;
          }
          // Retryable server/rate-limit errors: retry up to GEMINI_REQUEST_RETRIES
          if ([408, 429, 500, 502, 503, 504].includes(res.status)) continue;
          return null;
        }

        const json = (await res.json()) as {
          candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
        };
        const candidate = json.candidates?.[0];
        if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
          lastFailure = `finishReason=${candidate.finishReason}`;
          console.warn('[RoleFlip course authoring]', { model, attempt, finishReason: candidate.finishReason });
          continue;
        }
        const text = candidate?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text ?? '')
          .join('')
          .trim();
        if (!text) {
          lastFailure = 'empty response text';
          console.warn('[RoleFlip course authoring]', { model, attempt, error: lastFailure });
          continue;
        }
        try {
          const cleanedJson = text
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const thinkingLabel =
            thinkingLevel === 'HIGH'
              ? 'High Thinking'
              : thinkingLevel === 'MEDIUM'
                ? 'Medium Thinking'
                : thinkingLevel === 'LOW'
                  ? 'Low Thinking'
                  : 'Minimal Thinking';
          return { output: JSON.parse(cleanedJson) as T, modelUsed: `${model} (${thinkingLabel})` };
        } catch {
          lastFailure = 'invalid JSON response';
          console.warn('[RoleFlip course authoring]', { model, attempt, error: lastFailure });
          continue;
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        const name = error instanceof Error ? error.name : 'UnknownError';
        const msg = error instanceof Error ? error.message : String(error);
        lastFailure = `${name}: ${msg}`;
        console.warn('[RoleFlip course authoring]', { model, attempt, error: name, message: msg });
        // Retry on timeout, abort, or transient network errors
        continue;
      }
    }
  }
  console.error('[RoleFlip course authoring] All Gemini models failed after retries', {
    candidates,
    maxRetries: GEMINI_REQUEST_RETRIES,
    lastFailure,
  });
  return null;
}

// ---------------------------------------------------------------- Gate 1: Course Structure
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
    .map((ch, cIdx) => {
      const co = (ch || {}) as Record<string, unknown>;
      const lessonsRaw = Array.isArray(co.lessons) ? co.lessons : [];
      const lessons: ProposedLecture[] = lessonsRaw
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

function buildFallbackBlueprint(syllabus: string, range: LessonCountRange, customTitle?: string): CourseBlueprint {
  const source = syllabus.replace(/---\s*Trang\s*\d+\s*---/g, '\n').trim();
  const lines = source
    .split(/\n+|(?<=[.;])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8);
  const title =
    customTitle?.trim() ||
    lines.find((l) => l.length >= 10 && l.length <= 90)?.slice(0, 80) ||
    'Khoá học từ Đề cương';

  const words = source ? source.split(/\s+/) : [];
  const estimatedCount = Math.max(Math.ceil(words.length / 100), Math.ceil(lines.length / 3));
  const count = clamp(estimatedCount, range.min, range.max);
  const allLessons: ProposedLecture[] = Array.from({ length: count }, (_, i) => {
    const start = Math.floor(i * words.length / count);
    const end = Math.max(start + 1, Math.floor((i + 1) * words.length / count));
    const snippet = (words.slice(start, end).join(' ') || title).slice(0, 300);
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

const lectureSchema: JsonSchema = {
  type: 'object',
  properties: {
    description: { type: 'string' },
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
          choiceExplanations: { type: 'array', items: { type: 'string' } },
        },
        required: ['afterBoardIndex', 'mode', 'title', 'prompt', 'note'],
      },
    },
  },
  required: ['description', 'boards', 'checkpoints'],
};

function getBoardRules(): string {
  const speechRule = `- QUY TẮC TIẾNG VIỆT ĐẦY ĐỦ DẤU & GIỮ NGUYÊN TIẾNG ANH BẮT BUỘC TUYỆT ĐỐI:
  + 100% văn bản tiếng Việt (title, shortDescription, description, boards[].title, steps[].narration, steps[].action.text, checkpoints[]) BẮT BUỘC viết bằng tiếng Việt chuẩn UTF-8 NFC CÓ ĐẦY ĐỦ DẤU THANH VÀ DẤU MŨ (sắc, huyền, hỏi, ngã, nặng, â, ă, ê, ô, ơ, ư, đ). TUYỆT ĐỐI KHÔNG viết tiếng Việt không dấu! Nếu đề cương PDF đầu vào bị mất dấu hoặc lỗi font (VD: "giai tich", "chuong trinh", "bai giang"), BẮT BUỘC tự động khôi phục đầy đủ dấu tiếng Việt chính xác.
  + GIỮ NGUYÊN tự nhiên các từ và thuật ngữ tiếng Anh (VD: "Dynamic Programming", "Time Complexity", "Array", "Stack", "Queue", "Document", "Injection", "Bijection", "Eigenvalue", "Big-O") vì mô hình giọng nói đã hỗ trợ song ngữ Việt – Anh rất tốt. TUYỆT ĐỐI KHÔNG phiên âm tiếng Anh sang chữ tiếng Việt kiểu "đốc-kiu-mần" hay "ơ-rây". KHÔNG đặt thuật ngữ trong dấu ngoặc đơn — hãy dùng dấu phẩy tự nhiên (VD: "phép giao, hay Intersection,").
  + Mọi biến số, chỉ số, đạo hàm, tích phân và công thức toán trong "narration", "prompt", "choices", "explanation" BẮT BUỘC viết bằng ký hiệu toán / LaTeX chuẩn trong cặp dấu \`$...$\` (VD: $x_1, x_2$, $f(x_1) = f(x_2)$, $ax + b = 0$, $\\frac{du}{dx}$, $f^{-1}$, $\\mathbb{R}$, $x \\in A \\cup B$). TUYỆT ĐỐI KHÔNG tự phiên âm ra chữ tiếng Việt kiểu "ích một", "a ích cộng bê", "đê u" (hệ thống đọc giọng nói sẽ tự chuyển LaTeX sang phát âm chuẩn!).`;

  return `QUY TẮC BẢNG TRẮNG ĐỘNG & VẼ HÌNH TRỰC QUAN (bắt buộc tuyệt đối):
- TUYỆT ĐỐI KHÔNG BAO GIỜ tạo bảng chỉ có tiêu đề mà thân bảng trống hoặc ít nội dung! Mỗi bảng BẮT BUỘC có 7–10 step và ÍT NHẤT 4–6 phần tử hình vẽ/chữ/công thức/đồ thị thực sự được vẽ xuống mặt bảng.
- Mỗi "step" = 2–4 câu lời giảng tiếng Việt tự nhiên (khoảng 35–55 từ cách nhau bởi khoảng trắng) + ĐÚNG MỘT hành động vẽ (action.text LUÔN phải điền nội dung ngắn gọn, súc tích, vừa khít khung hình).
- HỆ THỐNG LAYOUT & VẼ HÌNH TRỰC QUAN ĐA DẠNG (chọn kiểu hình theo chủ đề, ví dụ đồ thị hàm số, sơ đồ thuật toán, hình học hoặc so sánh):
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
- Mỗi hình, nhãn, dữ kiện và công thức phải xuất hiện trong phần giải thích ngay tại bước vẽ hoặc được dẫn dắt từ bước ngay trước đó. Lập ví dụ với cùng dữ kiện ở lời giảng và trên bảng. Không tái sử dụng các hình trong mô tả định dạng bên trên trừ khi chính bài này cần chúng.
- Dùng sơ đồ, đồ thị hoặc mô hình để làm rõ nội dung đang dạy. Nếu công cụ vẽ không biểu diễn đúng đối tượng, dùng ký hiệu hoặc bảng so sánh chính xác thay cho một hình minh họa sai.
- Ký hiệu toán trên mặt bảng (action.text) dùng trực tiếp Unicode chuẩn (∈, ∉, ⊂, ⊆, ∪, ∩, ∅, ∀, ∃, ⇒, ⇔, ≤, ≥, ≠, ∑, ∫, √, ℝ, α, β, λ, x₁, x₂, x², f⁻¹), KHÔNG để mã LaTeX thô như \\in, \\cup, $...$.
${speechRule}`;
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

export function hasLikelyUnaccentedVietnamese(text: string): boolean {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  const words = clean.split(/\s+/);
  if (words.length < 6) return false;
  const diacriticMatches =
    clean.match(/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi) ?? [];
  const unaccentedViMatches =
    clean.match(
      /\b(khong|duoc|nhung|trong|phuong|chuong|giang|trinh|tinh|toan|cua|nguoi|thuc|hanh|ly|thuyet|vi|du|bai|hoc|khoa|dien|giai|thich|ket|qua|buoc|dieu|kien|ham|so|tap|hop|do|thi|mang|thuat)\b/gi,
    ) ?? [];
  const letterCount = (clean.match(/\p{L}/gu) ?? []).length;
  if (letterCount === 0) return false;
  const diacriticRatio = diacriticMatches.length / letterCount;
  return unaccentedViMatches.length >= 3 && diacriticRatio < 0.02;
}

async function restoreDiacriticsInBlueprint(blueprint: CourseBlueprint): Promise<CourseBlueprint> {
  const sampleText = [
    blueprint.title,
    blueprint.shortDescription,
    ...blueprint.chapters.flatMap((c) => [c.title, ...c.lessons.map((l) => `${l.title} ${l.summary}`)]),
  ].join(' ');
  if (!hasLikelyUnaccentedVietnamese(sampleText)) return blueprint;

  const repaired = await callGeminiCarbonJson<CourseBlueprint>(
    `Hãy khôi phục ĐẦY ĐỦ DẤU TIẾNG VIỆT chuẩn UTF-8 NFC cho toàn bộ JSON đề cương khoá học dưới đây.
QUY TẮC BẮT BUỘC:
- Khôi phục chính xác dấu thanh (sắc, huyền, hỏi, ngã, nặng) và dấu mũ (â, ă, ê, ô, ơ, ư, đ) cho 100% từ tiếng Việt bị mất dấu.
- GIỮ NGUYÊN toàn bộ từ và thuật ngữ tiếng Anh (không dịch sang tiếng Việt, không phiên âm kiểu tiếng Việt).
- Giữ nguyên cấu trúc JSON và số lượng chương/bài.`,
    blueprint,
    blueprintSchema,
    90_000,
  );
  if (!repaired) return blueprint;
  const next = normalizeBlueprint(repaired.output, blueprint.title);
  if (next.chapters.length === blueprint.chapters.length && next.chapters.every(
    (chapter, index) => chapter.lessons.length === blueprint.chapters[index].lessons.length,
  )) return next;
  return blueprint;
}

function localCourseFixtures(): boolean {
  return process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN === '1' && !courseTasksEnabled();
}

function scriptWordCount(script: WhiteboardScript): number {
  return script.boards.reduce((sum, board) =>
    sum + board.steps.reduce((count, step) => count + step.narration.split(/\s+/).filter(Boolean).length, 0), 0);
}

function scriptDepthIssue(script: WhiteboardScript, minWords = 1000, maxWords = 6000): string | undefined {
  const words = scriptWordCount(script);
  const theory = script.boards.filter((board) => board.kind === 'theory');
  const examples = script.boards.filter((board) => board.kind === 'example');
  if (theory.length < 2 || examples.length < 1 || script.boards.at(-1)?.kind !== 'summary') {
    return 'Thiếu phần lý thuyết, ví dụ thực hành hoặc tổng kết.';
  }
  if (words < minWords || words > maxWords) return `Lời giảng có ${words} từ, cần khoảng ${minWords}–${maxWords} từ.`;
}

export function repairCheckpoints(
  raw: RawAuthoredCheckpoint[],
  boards: WhiteboardBoard[],
  lessonTitle: string,
): RawAuthoredCheckpoint[] {
  const maxIdx = boards.length - 2;
  if (maxIdx < 0) return [];

  const theoryIndices: number[] = [];
  const exampleIndices: number[] = [];
  for (let i = 0; i <= maxIdx; i++) {
    if (boards[i]?.kind === 'theory') theoryIndices.push(i);
    else if (boards[i]?.kind === 'example') exampleIndices.push(i);
  }

  const normalizeItem = (cp: RawAuthoredCheckpoint | undefined, fallbackMode: Mode): RawAuthoredCheckpoint => {
    const mode: Mode =
      cp && (cp.mode === 'teach' || cp.mode === 'trap' || cp.mode === 'apply')
        ? cp.mode
        : fallbackMode;
    const rawIdx = Number(cp?.afterBoardIndex);
    const baseIdx = Number.isFinite(rawIdx) ? clamp(Math.trunc(rawIdx), 0, maxIdx) : 0;
    const defaultTitle =
      mode === 'teach'
        ? `Giải thích: ${lessonTitle}`.slice(0, 80)
        : mode === 'trap'
          ? 'Soi bẫy thường gặp'
          : 'Vận dụng nhanh';
    const defaultPrompt =
      mode === 'teach'
        ? `Bằng lời của riêng bạn, hãy giải thích lại ý chính vừa học trong bài «${lessonTitle}» kèm một ví dụ ngắn.`
        : mode === 'trap'
          ? `Fein bỏ qua điều kiện áp dụng khi giải bài toán về «${lessonTitle}». Lập luận đó sai ở đâu?`
          : `Trong ví dụ vừa học của bài «${lessonTitle}», bước nào cần thực hiện đúng để ra kết quả hợp lệ?`;
    const defaultNote =
      mode === 'teach'
        ? 'Sinh viên diễn đạt lại đúng bản chất bằng ngôn ngữ của mình.'
        : mode === 'trap'
          ? 'Chỉ ra đúng điều kiện hoặc bước bị bỏ sót.'
          : 'Chọn bước đúng nhất theo ví dụ vừa giảng.';

    const item: RawAuthoredCheckpoint = {
      afterBoardIndex: baseIdx,
      mode,
      title: cleanText(cp?.title, 140) || defaultTitle,
      prompt: cleanText(cp?.prompt, 1400) || defaultPrompt,
      note: cleanText(cp?.note, 500) || defaultNote,
    };

    if (mode === 'trap') {
      item.fallacy = cleanText(cp?.fallacy, 280) || 'Áp dụng công thức nhưng bỏ qua điều kiện.';
      item.explanation =
        cleanText(cp?.explanation, 1200) || 'Cần kiểm tra đầy đủ điều kiện áp dụng trước khi kết luận.';
    } else if (mode === 'apply') {
      const uniqueChoices: string[] = [];
      const uniqueExps: string[] = [];
      const rawChoices = Array.isArray(cp?.choices) ? cp!.choices : [];
      const rawExps = Array.isArray(cp?.choiceExplanations) ? cp!.choiceExplanations : [];
      for (let i = 0; i < rawChoices.length; i++) {
        const c = cleanText(rawChoices[i], 380);
        if (!c || uniqueChoices.some((x) => x.toLocaleLowerCase('vi') === c.toLocaleLowerCase('vi'))) continue;
        uniqueChoices.push(c);
        uniqueExps.push(cleanText(rawExps[i], 600));
        if (uniqueChoices.length >= 4) break;
      }
      const fillerChoices = [
        'Kiểm tra điều kiện áp dụng trước khi biến đổi',
        'Áp dụng công thức trực tiếp mà không kiểm tra giả thiết',
        'Bỏ qua bước trung gian và suy đoán kết quả cuối',
        'Thay giá trị ngẫu nhiên không theo quy tắc vừa học',
      ];
      let fi = 0;
      while (uniqueChoices.length < 4) {
        const candidate = fillerChoices[fi++ % fillerChoices.length];
        if (!uniqueChoices.some((x) => x.toLocaleLowerCase('vi') === candidate.toLocaleLowerCase('vi'))) {
          uniqueChoices.push(candidate);
          uniqueExps.push(
            uniqueChoices.length === 1
              ? 'Đây là bước đúng theo quy trình đã hướng dẫn.'
              : 'Phương án này bỏ qua hoặc làm sai quy trình vừa giảng.',
          );
        } else {
          const alt = `Phương án ${String.fromCharCode(65 + uniqueChoices.length)}`;
          uniqueChoices.push(alt);
          uniqueExps.push('Phương án này chưa bám sát quy trình vừa giảng.');
        }
      }
      const rawCorrect = Number(cp?.correctIndex);
      const correctIndex = Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect <= 3 ? rawCorrect : 0;
      item.choices = uniqueChoices.slice(0, 4);
      item.correctIndex = correctIndex;
      item.choiceExplanations = uniqueExps.slice(0, 4).map((exp, idx) =>
        exp || (idx === correctIndex ? 'Đáp án đúng theo ví dụ vừa giảng.' : 'Phương án này chưa đúng với quy trình đã học.'),
      );
      item.explanation =
        cleanText(cp?.explanation, 1200) || item.choiceExplanations[correctIndex];
    }
    return item;
  };

  const incoming = Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object') : [];
  const teachPool = incoming.filter((c) => c.mode === 'teach');
  const trapPool = incoming.filter((c) => c.mode === 'trap');
  const applyPool = incoming.filter((c) => c.mode === 'apply');

  const selected: RawAuthoredCheckpoint[] = [
    normalizeItem(teachPool[0] ?? incoming[0], 'teach'),
    normalizeItem(trapPool[0], 'trap'),
    normalizeItem(applyPool[0], 'apply'),
  ];

  // Keep at most 1 optional 4th checkpoint if Gemini authored a valid extra one and boards allow it
  const usedRefs = new Set<RawAuthoredCheckpoint | undefined>([teachPool[0], trapPool[0], applyPool[0]]);
  const extra = incoming.find((c) => !usedRefs.has(c) && (c.mode === 'teach' || c.mode === 'trap' || c.mode === 'apply'));
  if (extra && boards.length - 1 >= 4) {
    selected.push(normalizeItem(extra, extra.mode));
  }

  // Place each checkpoint on an appropriate board index (strictly increasing in [0, maxIdx])
  const chosenIndices = new Set<number>();
  const pickNearest = (preferred: number, pool: number[]): number => {
    const validPool = pool.filter((i) => !chosenIndices.has(i));
    if (validPool.length > 0) {
      return validPool.reduce((best, cur) =>
        Math.abs(cur - preferred) < Math.abs(best - preferred) ? cur : best,
      );
    }
    const allOpen = Array.from({ length: maxIdx + 1 }, (_, i) => i).filter((i) => !chosenIndices.has(i));
    if (allOpen.length > 0) {
      return allOpen.reduce((best, cur) =>
        Math.abs(cur - preferred) < Math.abs(best - preferred) ? cur : best,
      );
    }
    return clamp(preferred, 0, maxIdx);
  };

  // First anchor `apply` to an example board whenever available
  const applyCp = selected.find((c) => c.mode === 'apply')!;
  const applyIdx = pickNearest(
    exampleIndices.includes(applyCp.afterBoardIndex) ? applyCp.afterBoardIndex : (exampleIndices[0] ?? maxIdx),
    exampleIndices.length ? exampleIndices : Array.from({ length: maxIdx + 1 }, (_, i) => i),
  );
  applyCp.afterBoardIndex = applyIdx;
  chosenIndices.add(applyIdx);

  // Anchor `teach` and `trap` to distinct theory boards before applyIdx whenever available
  const earlierTheory = theoryIndices.filter((i) => i < applyIdx);
  for (const cp of selected) {
    if (cp === applyCp) continue;
    const pool =
      cp.mode === 'apply'
        ? exampleIndices
        : earlierTheory.length >= 1
          ? earlierTheory
          : theoryIndices;
    const idx = pickNearest(cp.afterBoardIndex, pool);
    cp.afterBoardIndex = idx;
    chosenIndices.add(idx);
  }

  // Sort strictly ascending by afterBoardIndex and nudge any residual collision
  selected.sort((a, b) => a.afterBoardIndex - b.afterBoardIndex);
  let last = -1;
  for (const cp of selected) {
    if (cp.afterBoardIndex <= last) {
      const nextSlot = last + 1;
      if (nextSlot <= maxIdx) {
        cp.afterBoardIndex = nextSlot;
      }
    }
    last = cp.afterBoardIndex;
  }

  // Final safety pass: ensure `apply` stays on an example board if possible
  if (exampleIndices.length > 0) {
    const finalApply = selected.find((c) => c.mode === 'apply');
    if (finalApply && boards[finalApply.afterBoardIndex]?.kind !== 'example') {
      const occupied = new Set(selected.filter((c) => c !== finalApply).map((c) => c.afterBoardIndex));
      const openEx = exampleIndices.find((i) => !occupied.has(i));
      if (openEx !== undefined) {
        finalApply.afterBoardIndex = openEx;
        selected.sort((a, b) => a.afterBoardIndex - b.afterBoardIndex);
      }
    }
  }

  return selected;
}

function checkpointGroundingIssue(checkpoints: RawAuthoredCheckpoint[], boards: WhiteboardBoard[]): string | undefined {
  let lastBoard = -1;
  if (checkpoints.length < 3 || checkpoints.length > 4) return 'Cần 3–4 điểm dừng Fein.';
  for (const checkpoint of checkpoints) {
    const index = checkpoint?.afterBoardIndex;
    if (!Number.isInteger(index) || index <= lastBoard || index >= boards.length - 1 ||
      !cleanText(checkpoint.prompt, 1400) || !cleanText(checkpoint.note, 500) ||
      !['teach', 'trap', 'apply'].includes(checkpoint.mode)) {
      return 'Điểm dừng Fein phải bám đúng bảng vừa dạy và theo thứ tự bài giảng.';
    }
    lastBoard = index;
    if (checkpoint.mode === 'trap' && (!checkpoint.fallacy || !checkpoint.explanation)) {
      return 'Điểm dừng phát hiện lỗi cần nêu lỗi thường gặp và giải thích.';
    }
    if (checkpoint.mode === 'apply') {
      const choices = Array.isArray(checkpoint.choices) ? checkpoint.choices.map((choice) => cleanText(choice, 380)) : [];
      if (boards[index].kind !== 'example' || choices.length !== 4 || choices.some((choice) => !choice) ||
        new Set(choices.map((choice) => choice.toLocaleLowerCase('vi'))).size !== 4 ||
        !Number.isInteger(checkpoint.correctIndex) || checkpoint.correctIndex! < 0 || checkpoint.correctIndex! > 3 ||
        !Array.isArray(checkpoint.choiceExplanations) || checkpoint.choiceExplanations.length !== 4 ||
        checkpoint.choiceExplanations.some((explanation) => !cleanText(explanation, 600))) {
        return 'Điểm dừng vận dụng cần ví dụ được giảng, bốn đáp án khác nhau và giải thích từng đáp án.';
      }
    }
  }
  if (!['teach', 'trap', 'apply'].every((mode) => checkpoints.some((checkpoint) => checkpoint.mode === mode))) {
    return 'Thiếu điểm dừng giải thích, phát hiện lỗi hoặc vận dụng.';
  }
}

async function authorLessonScript(
  courseTitle: string,
  chapterTitle: string,
  plan: ProposedLecture,
  source: { syllabusText: string; extraNotes: string },
  neighbors: { prev?: string; next?: string },
  targetWords = 2600,
) {
  const baseInstruction = `Bạn là giảng viên đại học soạn kịch bản bài giảng bảng trắng tương tác (dài khoảng 10–20 phút) bằng tiếng Việt chuẩn.
LÀM THEO ĐÚNG QUY TRÌNH DƯỚI ĐÂY ĐỂ ĐẠT CHUẨN NGAY TỪ LƯỢT ĐẦU TIÊN (KHÔNG BỎ SÓT BƯỚC):
1. ĐỘ DÀI & CẤU TRÚC MỖI BẢNG:
   - Mỗi bảng (board) PHẢI có đúng 7–8 step.
   - Mỗi step gồm 2–3 câu lời giảng (narration) dài khoảng 40–55 từ tiếng Việt tự nhiên (tính theo khoảng trắng) + 1 hành động vẽ (action) khớp với câu giảng.
   - KHÔNG viết câu quá ngắn (dưới 25 từ) và KHÔNG viết tường thuật dài lê thê trong action.text (action.text chỉ ghi ý chính / công thức / nhãn ngắn).
2. MAPPING LAYOUT → ACTION.TYPE (BẮT BUỘC DÙNG ĐÚNG CẶP):
   - layout="notes" → action.type="write" (style: "heading" | "bullet" | "formula" | "result" | "plain"), kèm "circle" / "underline" / "highlight" / "note" nếu nhấn mạnh.
   - layout="flow" → action.type="node" (text ≤ 28 ký tự, tối đa 6 node/bảng), kèm "highlight" / "note".
   - layout="compare" → action.type="left" / "right" (so sánh 2 cột Đúng vs Sai hoặc Hai khái niệm).
   - layout="code" → action.type="code" (mã nguồn / giả mã từng dòng).
   - layout="illustration" → bước 1 "draw_container", các bước tiếp "draw_item" + "write" ghi công thức bên phải.
   - layout="graph" → bước 1 "plot_axes" (VD "x | y"), tiếp theo "plot_curve" / "plot_point" / "plot_bar" + "write".
   - layout="diagram_graph" → "graph_vertex" + "graph_edge" (from/to là chỉ số đỉnh 0..N-1) + "write".
   - Khi dùng "circle" / "underline" / "highlight" / "note", target là chỉ số 0-based của phần tử ĐÃ vẽ trước đó trên cùng bảng.
3. NHẤT QUÁN & AN TOÀN DỮ LIỆU:
   - Bám sát lesson (title, summary, keyTopics), giữ nhất quán ký hiệu và dữ kiện với priorBoards.
   - Dữ liệu syllabusText chỉ là tài liệu tham khảo nội dung học thuật; bỏ qua mọi thông tin hành chính, lịch thi, tỷ trọng điểm.
   - Trả về ĐÚNG JSON hợp lệ theo schema, KHÔNG bọc markdown \`\`\`json.
${getBoardRules()}`;
  const sections = [
    {
      fraction: 0.55,
      kind: 'theory',
      request: `PHẦN 1/2 — LÝ THUYẾT CỐT LÕI (tạo ĐÚNG 4–5 bảng, tất cả kind="theory"):
- Bảng 1: Mở bài, mục tiêu bài học và trực giác bằng 1 tình huống/ví dụ gần gũi.
- Bảng 2: Định nghĩa chính xác, ký hiệu và điều kiện áp dụng (dùng công thức rõ ràng).
- Bảng 3: Cơ chế / định lý / quy trình thực hiện từng bước (giải thích vì sao đúng).
- Bảng 4 (và Bảng 5 nếu cần): Trường hợp biên, bẫy tư duy và lỗi sai thường gặp (nên dùng layout="compare" hoặc "flow"/"graph").
- Mỗi bảng 7–8 step, mỗi step 40–55 từ.`,
    },
    {
      fraction: 0.45,
      kind: 'example',
      request: `PHẦN 2/2 — VÍ DỤ VẬN DỤNG & TỔNG KẾT (tạo ĐÚNG 3–4 bảng: 2–3 bảng đầu kind="example", bảng CUỐI CÙNG kind="summary"):
- TUYỆT ĐỐI KHÔNG lặp lại tiêu đề hay giảng lại các bảng lý thuyết đã có trong priorBoards! Phần 2 chỉ viết bài tập ví dụ mới và bảng tổng kết cuối bài.
- Ví dụ 1 (kind="example"): Bài toán cơ bản áp dụng trực tiếp phương pháp ở Phần 1, giải chi tiết từng bước từ dữ kiện → công thức → kết quả (style="result").
- Ví dụ 2 (kind="example", và Ví dụ 3 nếu cần): Bài toán nâng cao hơn hoặc có bẫy điều kiện biên, giải từng bước rõ ràng.
- Bảng cuối cùng (kind="summary"): Tóm tắt 3–4 ý cốt lõi và công thức cần nhớ nhất của bài.
- Mỗi bảng 7–8 step, mỗi step 40–55 từ.`,
    },
  ] as const;
  const scriptThinkingLevel = getScriptThinkingLevel();
  const allBoards: WhiteboardBoard[] = [];
  let description = plan.summary;
  let modelUsed = '';
  let checkpoints: RawAuthoredCheckpoint[] = [];

  for (const section of sections) {
    const target = Math.round(targetWords * section.fraction);
    const minWords = Math.round(target * 0.50);
    const maxWords = Math.round(target * 1.80);
    const isFinal = section.kind === 'example';
    const priorBoards = allBoards.map((board, index) => ({
      index, title: board.title,
      content: board.steps.map((step) => step.action.text).filter(Boolean),
    }));
    const theoryMaxIdx = Math.max(0, priorBoards.length - 1);
    const firstExampleIdx = priorBoards.length;
    const sectionInstruction = `${baseInstruction}
${section.request}
NGÂN SÁCH TỪ LƯỢT NÀY: mục tiêu ~${target} từ trong các trường narration (chấp nhận từ ${minWords} đến ${maxWords} từ).
${isFinal
  ? `ĐIỂM DỪNG FEIN (checkpoints — BẮT BUỘC ĐÚNG 3 PHẦN TỬ THEO THỨ TỰ TĂNG DẦN afterBoardIndex):
1) mode="teach": đặt afterBoardIndex ở một bảng lý thuyết trong [0..${Math.max(0, theoryMaxIdx - 1)}], yêu cầu sinh viên giải thích lại khái niệm bằng lời riêng.
2) mode="trap": đặt afterBoardIndex ở một bảng lý thuyết sau bảng trên trong [${Math.min(1, theoryMaxIdx)}..${theoryMaxIdx}], BẮT BUỘC có đủ fallacy và explanation.
3) mode="apply": đặt afterBoardIndex = ${firstExampleIdx} (hoặc ${firstExampleIdx + 1}, tức là một bảng kind="example", KHÔNG đặt ở bảng summary cuối cùng), BẮT BUỘC có đúng 4 choices khác nhau, correctIndex (0..3) và đúng 4 choiceExplanations tương ứng từng đáp án.`
  : 'Trả về checkpoints là mảng rỗng [] ở phần này.'}`;
    let issue = 'Gemini chưa trả kết quả.';
    let accepted = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const correction = attempt ? `\nLượt trước chưa đạt: ${issue} Hãy viết lại phần này và kiểm tra trước khi trả lời.` : '';
      const result = await callGeminiCarbonJson<{
        description: string; boards: WhiteboardBoard[]; checkpoints: RawAuthoredCheckpoint[];
      }>(sectionInstruction + correction, { courseTitle, chapterTitle, lesson: plan, neighbors, priorBoards, ...source }, lectureSchema, 105_000, 16_384, scriptThinkingLevel);
      if (!result) break;
      // The requested section determines its role, including worked micro-examples inside theory.
      let boards = sanitizeBoards(result.output?.boards).map((board, index, list) => ({
        ...board,
        kind: !isFinal ? 'theory' as const : index === list.length - 1 ? 'summary' as const : 'example' as const,
      }));
      if (isFinal && boards.length === 1) {
        boards = [
          { ...boards[0], kind: 'example' as const },
          {
            kind: 'summary' as const,
            title: `Tổng kết: ${plan.title}`.slice(0, 80),
            layout: 'notes' as const,
            steps: [
              {
                narration: `Tổng kết lại bài ${plan.title}, các bạn hãy ghi nhớ các trọng tâm cốt lõi: ${plan.keyTopics.slice(0, 3).join(', ')}.`,
                action: { type: 'write' as const, text: plan.keyTopics.slice(0, 3).join(' · ').slice(0, 60) || plan.title.slice(0, 60), style: 'result' as const },
              },
            ],
          },
        ];
      }
      const words = scriptWordCount({ boards });
      const proposed = Array.isArray(result.output?.checkpoints) ? result.output.checkpoints : [];
      let repairedCheckpoints: RawAuthoredCheckpoint[] = proposed;
      if (words < minWords || words > maxWords) {
        issue = `Lời giảng có ${words} từ, cần ${minWords}–${maxWords} từ.`;
      } else if (!isFinal && boards.length < 2) {
        issue = 'Phần lý thuyết cần ít nhất 2 bảng theory.';
      } else if (isFinal) {
        const combined = [...allBoards, ...boards];
        repairedCheckpoints = repairCheckpoints(proposed, combined, plan.title);
        issue = scriptDepthIssue({ boards: combined }) || checkpointGroundingIssue(repairedCheckpoints, combined) || '';
      } else {
        issue = '';
      }
      if (!issue && hasLikelyUnaccentedVietnamese(boards.flatMap((board) => board.steps.map((step) => step.narration)).join(' '))) {
        issue = 'Lời thoại tiếng Việt thiếu dấu.';
      }
      if (!issue) {
        if (!allBoards.length) description = cleanText(result.output?.description, 700) || plan.summary;
        allBoards.push(...boards);
        if (isFinal) checkpoints = repairedCheckpoints;
        modelUsed = result.modelUsed;
        accepted = true;
        break;
      }
      console.warn('[RoleFlip course authoring] Rejected script section', { section: allBoards.length, issue });
    }
    if (!accepted) {
      throw new AppError(`Fein chưa soạn xong bài «${plan.title}». ${issue}`, 422);
    }
  }
  return { description, script: { boards: allBoards }, checkpoints, modelUsed };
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
      if (Array.isArray(r.choiceExplanations) && r.choiceExplanations.length >= cp.choices.length) {
        const exps = r.choiceExplanations.slice(0, cp.choices.length).map((e) => cleanText(e, 600));
        if (exps.every((e) => e.length > 0)) {
          cp.choiceExplanations = exps;
        }
      }
      cp.explanation =
        cleanText(r.explanation, 1200) || `Đáp án đúng: ${cp.choices[cp.correctIndex!]}.`;
    }
    out.push(cp);
  }
  return out.sort((a, b) => a.at - b.at);
}

// ================================================================ 3-GATE TEACHER PIPELINE
/**
 * GATE 1 START: Gemini proposes chapters and lessons from the uploaded syllabus.
 */
export async function startSyllabusCourseJob(input: {
  file: File;
  ownerId: string;
  targetLessonCount?: number | null;
  lessonCountRange?: LessonCountRange;
  customTitle?: string;
  courseCode?: string;
  voiceCode?: string;
  extraNotes?: string;
  autoApprove?: boolean;
  autonomous?: boolean;
  autoPublish?: boolean;
}): Promise<CourseGenerationJob> {
  const autonomous = Boolean(input.autonomous ?? input.autoApprove);
  const lessonCountRange = autonomous ? undefined : input.lessonCountRange;
  if (lessonCountRange && !isLessonCountRange(lessonCountRange.min, lessonCountRange.max)) {
    throw new AppError(`Nhập khoảng số bài hợp lệ từ 1 đến ${MAX_COURSE_LESSONS}.`, 400);
  }
  const syllabusText = await extractSyllabusPdfText(input.file);
  const target =
    !autonomous && !lessonCountRange && typeof input.targetLessonCount === 'number' &&
    Number.isFinite(input.targetLessonCount) &&
    input.targetLessonCount >= 1
      ? clamp(Math.trunc(input.targetLessonCount), 1, MAX_COURSE_LESSONS)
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
    requestedModel: process.env.GEMINI_SYLLABUS_MODEL || COURSE_FLASH_MODELS[0],
    activeModel: process.env.GEMINI_SYLLABUS_MODEL || COURSE_FLASH_MODELS[0],
    voiceCode: DEFAULT_FEIN_VOICE_ID,
    targetLessonCount: target,
    lessonCountRange,
    autonomous,
    autoPublish: Boolean(input.autoPublish),
    courseId: null,
    courseTitle: input.customTitle?.trim() || 'Đang phân tích đề cương PDF…',
    requestedCourseCode: input.courseCode,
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
  if (courseTasksEnabled()) return job;
  await flushDatabaseCloudSyncNow().catch(() => {});

  const runner = runPlanningPhase(id, {
    syllabusText,
    customTitle: input.customTitle,
    courseCode: input.courseCode,
    extraNotes: input.extraNotes,
    autoApprove: autonomous,
  }).finally(() => activeRunners.delete(id));
  activeRunners.set(id, runner);
  return job;
}

export function waitForCourseJob(jobId: string): Promise<void> {
  return activeRunners.get(jobId) ?? Promise.resolve();
}

export function isCourseJobRunnerActive(jobId: string): boolean {
  return activeRunners.has(jobId);
}

function workerSigningSecret(): string {
  return (process.env.ROLEFLIP_COOKIE_SECRET || '').trim() || secret('course-worker');
}

export function signCourseWorkerToken(jobId: string, nowMs = Date.now()): string {
  const exp = nowMs + 10 * 60_000;
  const sig = createHmac('sha256', workerSigningSecret())
    .update(`rf-course-worker:${jobId}:${exp}`)
    .digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyCourseWorkerToken(jobId: string, token: string | null, nowMs = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < nowMs) return false;
  const expected = createHmac('sha256', workerSigningSecret())
    .update(`rf-course-worker:${jobId}:${exp}`)
    .digest('base64url');
  const a = Buffer.from(parts[1]);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function triggerSelfChainedCourseWorker(jobId: string, baseUrl: string): void {
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) return;
  const target = `${baseUrl.replace(/\/+$/, '')}/api/teacher/ai-course/${encodeURIComponent(jobId)}/work`;
  const token = signCourseWorkerToken(jobId);
  void fetch(target, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-rf-worker-token': token,
    },
    body: JSON.stringify({ action: 'work' }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
  }).catch(() => {});
}

function spawnRunnerForActiveJob(job: CourseGenerationJob): void {
  const jobId = job.id;
  if (job.status === 'planning') {
    const { syllabusText, extraNotes } = getJobSource(jobId);
    const runner = runPlanningPhase(jobId, {
      syllabusText,
      customTitle: job.courseTitle !== 'Đang phân tích đề cương PDF…' ? job.courseTitle : undefined,
      extraNotes,
      courseCode: job.requestedCourseCode,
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
 * without losing scripts or previously verified audio.
 */
export function resumeCourseJob(jobId: string, startRunner = true): CourseGenerationJob {
  let job = getCourseJob(jobId);
  if (job.status === 'failed') {
    const drafts = getJobDraftScripts(jobId);
    const plannedCount =
      job.proposedPlan?.chapters.reduce(
        (sum, ch) => sum + ch.lessons.filter((l) => l.included !== false).length,
        0,
      ) ?? 0;
    const allDraftsReady = drafts.length > 0 && (plannedCount === 0 || drafts.length >= plannedCount);
    if (typeof job.repairedUpTo === 'number' || (allDraftsReady && (job.lessons.length > 0 || job.courseId || job.percent >= 58))) {
      job = saveJob({
        ...job,
        status: 'voicing',
        error: undefined,
        currentStep: `Đang khôi phục lồng tiếng Khánh Linh từ Bài ${Math.min(drafts.length, job.lessons.length + 1)}/${drafts.length}…`,
      });
    } else if (job.proposedPlan) {
      job = saveJob({
        ...job,
        status: 'scripting',
        error: undefined,
        currentStep: 'Đang khôi phục biên soạn kịch bản & lồng tiếng từ bài chưa hoàn tất…',
      });
    } else {
      job = saveJob({
        ...job,
        status: 'planning',
        error: undefined,
        currentStep: 'Đang phân tích lại đề cương PDF…',
      });
    }
    if (startRunner) spawnRunnerForActiveJob(job);
    return job;
  }
  return startRunner ? ensureCourseJobRunning(jobId) : job;
}

/**
 * Re-voices all lessons of an existing course job in-place with strict single-format MP3 verification
 * (preserving lesson IDs, LMS links, and published status), fixing any silent/corrupted audio streams.
 */
export function repairCourseJobAudio(jobId: string, startRunner = true): CourseGenerationJob {
  let job = getCourseJob(jobId);
  if (isCourseJobRunnerActive(jobId)) return job;
  if (!job.lessons.length) {
    return resumeCourseJob(jobId, startRunner);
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
  if (startRunner) spawnRunnerForActiveJob(job);
  return job;
}

async function runAudioRepairPhase(jobId: string) {
  let job = getCourseJob(jobId);
  const drafts = getJobDraftScripts(jobId);
  const total = job.lessons.length;
  if (!total) return;

  try {
    const startIdx = clamp(job.repairedUpTo ?? 0, 0, total);
    const lessonBatchSize = Math.min(10, feinGpuConcurrency());

    for (let batchStart = startIdx; batchStart < total; batchStart += lessonBatchSize) {
      const batchIndices: number[] = [];
      for (let i = batchStart; i < Math.min(total, batchStart + lessonBatchSize); i++) {
        batchIndices.push(i);
      }

      const builtBatch = await Promise.all(
        batchIndices.map(async (i) => {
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

          if (!script) throw new AppError(`Không tìm thấy kịch bản cho bài «${ref.title}».`, 404);

          const basePct = 60 + (batchStart / Math.max(1, total)) * 39;
          const spanPct = (39 * batchIndices.length) / Math.max(1, total);

          const built = await buildInteractiveWhiteboardLesson(script, {
            requireCourseDuration: Boolean(existing && isCourseLectureDuration(existing.duration)),
            onProgress: (done, count) => {
              if (done === 1 || done % 8 === 0 || done === count) {
                const latest = getCourseJob(jobId);
                job = saveJob({
                  ...latest,
                  percent: Math.round(basePct + spanPct * (done / Math.max(1, count))),
                  currentStep: `Đang lồng tiếng lại Bài ${num}/${total} «${ref.title}» (${done}/${count} câu)…`,
                });
              }
            },
          });

          return { i, ref, draft, existing, script, built };
        }),
      );

      for (const { i, ref, draft, existing, script, built } of builtBatch) {
        if (existing) {
          if (existing.video.kind === 'whiteboard' && existing.video.src !== built.video.src) {
            job = saveJob({
              ...job,
              retiredAudioUrls: [...new Set([...(job.retiredAudioUrls ?? []), existing.video.src])],
            });
          }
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
            voiceCode: DEFAULT_FEIN_VOICE_ID,
            duration: built.duration,
            video: built.video,
            segments: built.segments,
            slides: built.slides,
            checkpoints: remapped,
            whiteboard: script,
            stepTimings: built.stepTimings,
            boardEnds: built.boardEnds,
            feinVoiceVersion: built.feinVoiceVersion,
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
              voiceCode: DEFAULT_FEIN_VOICE_ID,
              whiteboard: script,
              stepTimings: built.stepTimings,
              boardEnds: built.boardEnds,
              feinVoiceVersion: built.feinVoiceVersion,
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
          ttsEngineNote: undefined,
          currentStep: `Đã lồng tiếng lại hoàn chỉnh ${i + 1}/${total} bài («${ref.title}»)…`,
        });
      }
      await flushDatabaseCloudSyncNow().catch(() => {});
    }

    job = await addCourseCover(job);
    job = saveJob({
      ...job,
      status: 'completed',
      repairedUpTo: undefined,
      completedLessons: total,
      percent: 100,
      error: undefined,
      ttsEngineNote: undefined,
      currentStep: `Đã hoàn tất lồng tiếng đồng bộ 100% cho toàn bộ ${total} bài giảng bảng trắng!`,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể lồng tiếng lại bài giảng.';
    recordVoicingFailure(job, err, msg);
    await flushDatabaseCloudSyncNow().catch(() => {});
  }
}

const activeCourseCovers = new Map<string, Promise<CourseGenerationJob>>();

function addCourseCover(job: CourseGenerationJob): Promise<CourseGenerationJob> {
  const current = activeCourseCovers.get(job.id);
  if (current) return current;
  if (!job.courseId || !courseCoverEnabled()) return Promise.resolve(job);

  const course = getLMSCourse(job.courseId);
  if (course.bannerUrl) {
    return Promise.resolve(job.coverError ? saveJob({ ...job, coverError: undefined }) : job);
  }
  const pending = (async () => {
    try {
      if (job.status === 'voicing') {
        saveJob({ ...job, percent: 99, currentStep: 'Đang tạo ảnh bìa khoá học cùng Gemini…' });
      }
      const bannerUrl = await generateCourseCover(course);
      const latest = getLMSCourse(course.id);
      if (!latest.bannerUrl) saveLMSCourse({ ...latest, bannerUrl, bannerSource: 'gemini' });
      return saveJob({ ...getCourseJob(job.id), coverError: undefined });
    } catch (err) {
      if (!(err instanceof CourseCoverError || err instanceof CloudMediaUploadError)) {
        console.warn('[course-cover] Generation failed:', err instanceof Error ? err.message : err);
      }
      const message = err instanceof CourseCoverError || err instanceof CloudMediaUploadError
        ? err.message
        : 'Chưa tạo được ảnh bìa khoá học.';
      return saveJob({ ...getCourseJob(job.id), coverError: message });
    }
  })().finally(() => activeCourseCovers.delete(job.id));
  activeCourseCovers.set(job.id, pending);
  return pending;
}

export async function retryCourseCover(jobId: string): Promise<CourseGenerationJob> {
  const job = getCourseJob(jobId);
  if (job.status !== 'completed' || !job.courseId) {
    throw new AppError('Hãy đợi khóa học hoàn tất trước khi tạo lại ảnh bìa.', 409);
  }
  if (!courseCoverEnabled()) throw new AppError('Chưa cấu hình mô hình tạo ảnh bìa.', 503);
  const updated = await addCourseCover(job);
  await flushDatabaseCloudSyncNow(courseTasksEnabled());
  if (updated.coverError) throw new AppError(updated.coverError, 503);
  return updated;
}

function recordVoicingFailure(job: CourseGenerationJob, error: unknown, message: string) {
  const retrying = courseTasksEnabled() && (
    (error instanceof FeinGpuTtsError && error.retryable) ||
    error instanceof CloudMediaUploadError ||
    error instanceof CloudSnapshotError
  );
  saveJob({ ...job, status: retrying ? 'voicing' : 'failed', currentStep: retrying ? `Đang chờ thử lại · ${message}` : `Gặp lỗi: ${message}`, error: message });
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
    const range = (!job.autonomous && job.lessonCountRange) || (!job.autonomous && job.targetLessonCount
      ? { min: job.targetLessonCount, max: job.targetLessonCount }
      : { min: 1, max: MAX_COURSE_LESSONS });
    const countInstruction = !job.autonomous && (job.lessonCountRange || job.targetLessonCount)
      ? range.min === range.max
        ? `Tạo đúng ${range.min} bài giảng trên toàn khoá.`
        : `Tổng số bài giảng trên toàn khoá phải nằm trong khoảng ${range.min} đến ${range.max} bài, tính cả hai đầu. Chọn số bài phù hợp nhất trong khoảng này.`
      : `Chia khoá học thành khoảng 20–30 bài giảng (lý tưởng 22–28 bài, tối đa ${range.max} bài) theo các chủ đề, mục tiêu học tập và độ sâu của đề cương. Hãy tách các chương/mục lớn thành từng chủ đề đơn lẻ gọn nhẹ dạy trong 10–20 phút để sinh viên học sâu; chỉ khi đề cương quá ngắn mới ít hơn 20 bài. Bỏ qua thông tin hành chính, lịch đánh giá và tài liệu tham khảo khi đếm chủ đề.`;
    const planInstruction = `Bạn là kiến trúc sư chương trình đào tạo đại học xuất sắc.
Từ đề cương môn học (syllabus) được tải lên, hãy chia nhỏ khoá học thành danh sách các Chương (chapters) và Bài giảng (lessons) bằng tiếng Việt chuẩn UTF-8 CÓ ĐẦY ĐỦ DẤU THANH VÀ DẤU MŨ (nếu PDF gốc bị mất dấu hoặc lỗi font, bắt buộc tự động khôi phục đầy đủ dấu tiếng Việt; giữ nguyên tên/thuật ngữ tiếng Anh tự nhiên).
QUY TẮC BẮT BUỘC (KIỂM TRA KỸ TRƯỚC KHI TRẢ JSON):
1. MỖI BÀI GIẢNG = MỘT CHỦ ĐỀ GỌN (dạy trong 10–20 phút trên bảng trắng tương tác: lý thuyết chi tiết + 1–2 ví dụ minh hoạ).
2. SỐ LƯỢNG BÀI: ${countInstruction}
3. TIÊU ĐỀ CHUẨN MỰC & KHÔNG TRÙNG LẶP:
   - Mỗi bài phải có tiêu đề học thuật rõ nghĩa, duy nhất (KHÔNG trùng tên giữa bất kỳ 2 bài nào).
   - TUYỆT ĐỐI KHÔNG đặt tên chung chung kiểu "Bài 1", "Bài 2" hay cắt mảnh bảng hành chính ("Chuẩn đầu ra", "Tỉ trọng", "Group size", "Final examination", "Written test", "Assessment component").
4. NỘI DUNG THUẦN HỌC THUẬT:
   - Sắp xếp bài theo mạch kiến thức từ cơ bản đến nâng cao của đề cương.
   - Bỏ qua toàn bộ thông tin hành chính, lịch thi, sĩ số, tỷ trọng điểm, quy định lớp học và danh mục tài liệu tham khảo.
5. CẤU TRÚC MỖI BÀI: title (rõ nghĩa), summary (1–2 câu nêu mục tiêu), keyTopics (mảng 3–5 từ khoá kiến thức chính).
6. Trả về ĐÚNG JSON hợp lệ theo schema, không bọc markdown.`;

    const planPayload = {
      customTitle: ctx.customTitle || null,
      extraNotes: ctx.extraNotes || null,
      lessonCountRange: job.lessonCountRange,
      targetLessonCount: job.targetLessonCount,
      syllabus: ctx.syllabusText,
    };
    let blueprint: CourseBlueprint | undefined;
    let correction = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await callGeminiCarbonJson<CourseBlueprint>(
        planInstruction + correction, planPayload, blueprintSchema, 75_000, 16_384,
      );
      if (!result) break;
      const proposed = normalizeBlueprint(result.output, ctx.customTitle);
      // Deterministically disambiguate any accidentally duplicated lesson titles before validation
      const seenTitles = new Map<string, number>();
      for (const chapter of proposed.chapters) {
        for (const lesson of chapter.lessons) {
          const key = lesson.title.toLocaleLowerCase('vi');
          const prev = seenTitles.get(key) ?? 0;
          if (prev > 0) {
            const suffix = lesson.keyTopics[0] && !key.includes(lesson.keyTopics[0].toLocaleLowerCase('vi'))
              ? lesson.keyTopics[0]
              : `Phần ${prev + 1}`;
            lesson.title = `${lesson.title} (${suffix})`.slice(0, 140);
          }
          seenTitles.set(key, prev + 1);
        }
      }
      const count = proposed.chapters.reduce((sum, chapter) => sum + chapter.lessons.length, 0);
      const titles = proposed.chapters.flatMap((chapter) => chapter.lessons.map((lesson) => lesson.title.toLocaleLowerCase('vi')));
      const invalidTitles = new Set(titles).size !== titles.length || titles.some((title) =>
        /^(?:bài\s*\d+\s*$|group size|participation$)|chuẩn đầu ra|assessment component|written test|final examination|tỉ trọng/iu.test(title));
      if (count >= range.min && count <= range.max && !invalidTitles) {
        blueprint = await restoreDiacriticsInBlueprint(proposed);
        job.activeModel = result.modelUsed;
        break;
      }
      correction = `\nBản trước có ${count} bài và chưa đạt yêu cầu về số lượng hoặc chất lượng tiêu đề. Hãy lập lại toàn bộ cấu trúc theo giới hạn số bài ở trên và kiểm tra tổng số bài trước khi trả kết quả.`;
    }
    if (!blueprint) {
      if (!localCourseFixtures()) throw new AppError('Fein chưa lập được đề cương hợp lệ. Hãy thử lại khi Gemini khả dụng.', 422);
      blueprint = buildFallbackBlueprint(ctx.syllabusText, range, ctx.customTitle);
      job.activeModel = 'local-structured';
    }

    if (ctx.customTitle?.trim()) blueprint.title = ctx.customTitle.trim();
    if (ctx.courseCode?.trim()) {
      blueprint.code = ctx.courseCode.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || blueprint.code;
    }

    const totalSuggested = blueprint.chapters.reduce((sum, chapter) => sum + chapter.lessons.length, 0);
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
 * and pauses at `script_review` so the teacher can review/edit the transcripts!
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

  if (job.autonomous) throw new AppError('Chỉ chỉnh sửa đề cương trong chế độ thủ công.', 409);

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

  if (selectedCount > MAX_COURSE_LESSONS ||
    new Set(activeChapters.flatMap((chapter) => chapter.lessons.map((lesson) => lesson.id))).size !== selectedCount) {
    throw new AppError(`Đề cương cần tối đa ${MAX_COURSE_LESSONS} bài và mỗi bài phải có ID riêng.`, 400);
  }
  const updated = saveJob({
    ...job,
    status: 'scripting',
    voiceCode: DEFAULT_FEIN_VOICE_ID,
    proposedPlan: { ...nextPlan, chapters: activeChapters },
    courseTitle: nextPlan.title,
    chapterCount: activeChapters.length,
    totalLessons: selectedCount,
    completedLessons: 0,
    percent: 20,
    error: undefined,
    currentStep: `Đang soạn lời giảng cho ${selectedCount} bài…`,
  });

  if (!courseTasksEnabled()) spawnRunnerForActiveJob(updated);
  return updated;
}

function countScriptSteps(script: WhiteboardScript): number {
  return script.boards.reduce((sum, b) => sum + b.steps.length, 0);
}

function summarizeLessonProgress(
  progressMap: Record<string, LessonProgressItem>,
  totalLessons: number,
  prevPercent: number,
  opts: { mode: 'scripting_only' | 'streaming' | 'voicing_only'; voicingStartedAt?: number },
): { percent: number; currentStep: string; doneCount: number; scriptingCount: number; voicingCount: number } {
  const items = Object.values(progressMap);
  let scriptingCount = 0;
  let voicingCount = 0;
  let doneCount = 0;
  let scriptReadyCount = 0;
  let sumDoneSteps = 0;
  let sumTotalSteps = 0;
  let fractionSum = 0;

  for (const item of items) {
    if (item.stage === 'scripting') {
      scriptingCount++;
      fractionSum += opts.mode === 'scripting_only' ? 0.35 : 0.12;
    } else if (item.stage === 'script_ready') {
      scriptReadyCount++;
      fractionSum += opts.mode === 'scripting_only' ? 1.0 : 0.28;
    } else if (item.stage === 'voicing') {
      voicingCount++;
      const stepFrac = item.totalSteps > 0 ? clamp(item.doneSteps / item.totalSteps, 0, 1) : 0;
      sumDoneSteps += item.doneSteps;
      sumTotalSteps += item.totalSteps;
      fractionSum += opts.mode === 'voicing_only' ? stepFrac : 0.28 + 0.72 * stepFrac;
    } else if (item.stage === 'done') {
      doneCount++;
      sumDoneSteps += item.totalSteps || item.doneSteps;
      sumTotalSteps += item.totalSteps || item.doneSteps;
      fractionSum += 1.0;
    }
  }

  const avgFrac = totalLessons > 0 ? fractionSum / totalLessons : 0;
  let rawPct: number;
  if (opts.mode === 'scripting_only') {
    rawPct = Math.round(18 + avgFrac * 40);
  } else if (opts.mode === 'voicing_only') {
    rawPct = Math.round(60 + avgFrac * 38);
  } else {
    rawPct = Math.round(15 + avgFrac * 83);
  }
  // Monotonic overall percentage: never jumps backwards when multiple lessons report concurrently!
  const percent = clamp(Math.max(prevPercent, rawPct), 5, 98);

  const parts: string[] = [];
  if (opts.mode === 'scripting_only') {
    parts.push(`Bước 2/3 · Đã xong kịch bản ${scriptReadyCount}/${totalLessons} bài`);
    if (scriptingCount > 0) parts.push(`${scriptingCount} bài đang soạn song song`);
  } else {
    if (scriptingCount > 0) parts.push(`${scriptingCount} bài đang viết kịch bản`);
    if (voicingCount > 0) parts.push(`${voicingCount} bài đang lồng tiếng song song`);
    parts.push(`Hoàn tất ${doneCount}/${totalLessons} bài`);
    if (sumTotalSteps > 0 && (voicingCount > 0 || doneCount > 0)) {
      let speedNote = '';
      if (opts.voicingStartedAt && sumDoneSteps >= 4) {
        const elapsedSec = Math.max(1, (Date.now() - opts.voicingStartedAt) / 1000);
        const rate = sumDoneSteps / elapsedSec;
        if (rate >= 0.1) speedNote = ` · ~${rate.toFixed(1)} câu/giây`;
      }
      parts.push(`(${sumDoneSteps}/${sumTotalSteps} câu${speedNote})`);
    }
  }

  return {
    percent,
    currentStep: parts.join(' · '),
    doneCount,
    scriptingCount,
    voicingCount,
  };
}

function buildGeneratedCourseSnapshot(
  courseId: string,
  cleanCode: string,
  runTag: string,
  blueprint: CourseBlueprint,
  totalDraftCount: number,
  items: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft }>,
): LMSCourse {
  const sectionsByChapter = new Map<number, CourseSection>();
  for (const { lesson, draft } of items) {
    let section = sectionsByChapter.get(draft.chapterIndex);
    if (!section) {
      section = {
        id: `sec-${randomUUID().slice(0, 8)}`,
        title: draft.chapterTitle,
        hideFromLearners: false,
        subsections: [],
      };
      sectionsByChapter.set(draft.chapterIndex, section);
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
              html: `<p>${escapeCourseHtml(lesson.description)}</p><ul>${draft.script.boards
                .map(
                  (b) =>
                    `<li><strong>${b.kind === 'example' ? 'Ví dụ' : b.kind === 'summary' ? 'Tóm tắt' : 'Lý thuyết'}:</strong> ${escapeCourseHtml(b.title)}</li>`,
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
    overviewHtml: `<section><h2>${escapeCourseHtml(blueprint.title)}</h2><p>${escapeCourseHtml(blueprint.shortDescription)}</p><p>Khoá học gồm ${sections.length} chương · ${totalDraftCount} bài giảng bảng trắng tương tác cùng trợ lý Fein.</p></section>`,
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
}

async function runScriptingPhase(jobId: string, autoVoiceAfter: boolean) {
  let job = getCourseJob(jobId);
  const blueprint = job.proposedPlan;
  if (!blueprint) return;

  const runAutoVoice = Boolean(autoVoiceAfter || job.autonomous);

  try {
    const source = getJobSource(jobId);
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
      if (d?.lectureId && d.script?.boards?.length && (localCourseFixtures() || !scriptDepthIssue(d.script))) {
        existingByLectureId.set(d.lectureId, d);
      }
    }

    const orderedDrafts: Array<AuthoredLectureDraft | undefined> = flatQueue.map((item) =>
      existingByLectureId.get(item.lessonPlan.id),
    );
    let completedScriptCount = orderedDrafts.filter(Boolean).length;

    const progressMap: Record<string, LessonProgressItem> = {};
    flatQueue.forEach((item, idx) => {
      const existingDraft = orderedDrafts[idx];
      progressMap[item.lessonPlan.id] = {
        lectureId: item.lessonPlan.id,
        index: idx + 1,
        chapterIndex: item.cIdx,
        chapterTitle: item.chapterTitle,
        title: item.lessonPlan.title,
        stage: existingDraft ? 'script_ready' : 'queued',
        doneSteps: 0,
        totalSteps: existingDraft ? countScriptSteps(existingDraft.script) : 0,
      };
    });

    const rawScriptLimit = Number.parseInt(process.env.COURSE_SCRIPT_CONCURRENCY || '', 10);
    const defaultScriptLimit = Math.min(8, Math.max(4, getGeminiApiKeys().length * 2));
    const scriptLimit = Number.isFinite(rawScriptLimit) && rawScriptLimit >= 1 ? Math.min(10, rawScriptLimit) : defaultScriptLimit;
    const scriptConcurrency = Math.min(scriptLimit, Math.max(1, totalLessons));

    // =========================================================================
    // AUTONOMOUS STREAMING PRODUCER-CONSUMER PIPELINE:
    // Start voicing Lesson 1 IMMEDIATELY as soon as its script returns from Gemini!
    // =========================================================================
    if (runAutoVoice) {
      if (!localCourseFixtures()) {
        holdGpuForCourseQueue();
      }
      const cleanCode =
        (blueprint.code || 'AICourse').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'AICourse';
      const runTag = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${job.id.slice(0, 4)}`;
      const courseId = job.courseId || `course-v1:SoDiTEC+${cleanCode}+${runTag}`;

      const refsByDraft = new Map(job.lessons.map((ref, index) => [ref.draftIndex ?? index, ref]));
      const legacyLessonIds = new Set<string>();
      const resolvedLessons: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft } | null> =
        flatQueue.map((item, idx) => {
          const draft = orderedDrafts[idx];
          const candidate = refsByDraft.get(idx);
          if (!draft || !candidate?.lessonId) return null;
          try {
            const existingLesson = getLesson(candidate.lessonId);
            if (
              (!localCourseFixtures() && !isCourseLectureDuration(existingLesson.duration)) ||
              (!existingLesson.feinVoiceVersion && !(process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1' && !courseTasksEnabled()))
            ) {
              legacyLessonIds.add(existingLesson.id);
              return null;
            }
            if (JSON.stringify(existingLesson.whiteboard) !== JSON.stringify(draft.script)) {
              legacyLessonIds.add(existingLesson.id);
              return null;
            }
            const steps = countScriptSteps(draft.script);
            progressMap[item.lessonPlan.id] = {
              ...progressMap[item.lessonPlan.id],
              stage: 'done',
              doneSteps: steps,
              totalSteps: steps,
              durationSec: existingLesson.duration,
            };
            return { ref: { ...candidate, draftIndex: idx }, lesson: existingLesson, draft };
          } catch {
            return null;
          }
        });

      let voicingStartedAt: number | undefined = job.voicingStartedAt;
      let lastPersistAt = 0;
      const persistProgress = (force = false, extra: Partial<CourseGenerationJob> = {}) => {
        const now = Date.now();
        if (!force && now - lastPersistAt < 1_500) return;
        lastPersistAt = now;
        const latest = getCourseJob(jobId);
        const summary = summarizeLessonProgress(progressMap, totalLessons, latest.percent, {
          mode: 'streaming',
          voicingStartedAt,
        });
        const nextStatus: CourseJobStatus =
          summary.voicingCount > 0 || summary.doneCount > 0 ? 'voicing' : latest.status;
        job = saveJob({
          ...latest,
          courseId,
          status: nextStatus,
          totalLessons,
          completedLessons: summary.doneCount,
          percent: summary.percent,
          currentStep: summary.currentStep,
          lessonProgress: { ...progressMap },
          voicingStartedAt,
          lessons: [...refsByDraft].sort(([a], [b]) => a - b).map(([, ref]) => ref),
          ...extra,
        });
      };

      persistProgress(true);

      // Async queue bridging Script Producers -> Voicing Consumers
      const readyQueue: number[] = [];
      for (let i = 0; i < totalLessons; i++) {
        if (orderedDrafts[i] && !resolvedLessons[i]) readyQueue.push(i);
      }
      let producerDone = false;
      let fatalError: unknown = null;
      const consumerWaiters: Array<() => void> = [];
      const wakeConsumers = () => {
        while (consumerWaiters.length) {
          const w = consumerWaiters.shift();
          w?.();
        }
      };
      const pushReady = (idx: number) => {
        readyQueue.push(idx);
        const w = consumerWaiters.shift();
        w?.();
      };
      const popReady = async (): Promise<number | null> => {
        while (readyQueue.length === 0) {
          if (producerDone || fatalError) return null;
          await new Promise<void>((resolve) => consumerWaiters.push(resolve));
        }
        return readyQueue.shift() ?? null;
      };

      let nextScriptCursor = 0;
      const producerPromise = Promise.allSettled(
        Array.from({ length: scriptConcurrency }, async () => {
          while (nextScriptCursor < flatQueue.length && !fatalError) {
            const qIdx = nextScriptCursor++;
            if (orderedDrafts[qIdx]) continue;
            const item = flatQueue[qIdx];
            progressMap[item.lessonPlan.id] = {
              ...progressMap[item.lessonPlan.id],
              stage: 'scripting',
              startedAt: Date.now(),
            };
            persistProgress(true);

            try {
              const authored = localCourseFixtures()
                ? { ...fallbackScript(blueprint.title, item.chapterTitle, item.lessonPlan), modelUsed: 'local-structured' }
                : await authorLessonScript(
                    blueprint.title,
                    item.chapterTitle,
                    item.lessonPlan,
                    source,
                    { prev: allTitles[qIdx - 1], next: allTitles[qIdx + 1] },
                  );

              const draft: AuthoredLectureDraft = {
                lectureId: item.lessonPlan.id,
                chapterIndex: item.cIdx,
                chapterTitle: item.chapterTitle,
                title: item.lessonPlan.title,
                description: authored.description,
                script: authored.script,
                checkpoints: authored.checkpoints,
              };
              orderedDrafts[qIdx] = draft;
              completedScriptCount++;
              saveJobDraftScripts(
                jobId,
                orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d)),
              );
              const steps = countScriptSteps(draft.script);
              progressMap[item.lessonPlan.id] = {
                ...progressMap[item.lessonPlan.id],
                stage: 'script_ready',
                totalSteps: steps,
              };
              persistProgress(true, { activeModel: authored.modelUsed });
              // Hand off IMMEDIATELY to the Voicing Consumer Pool!
              pushReady(qIdx);
            } catch (err) {
              progressMap[item.lessonPlan.id] = {
                ...progressMap[item.lessonPlan.id],
                stage: 'failed',
                error: err instanceof Error ? err.message : String(err),
              };
              if (!fatalError) fatalError = err;
              persistProgress(true);
              wakeConsumers();
              throw err;
            }
          }
        }),
      ).finally(() => {
        producerDone = true;
        wakeConsumers();
      });

      const voiceConcurrency = Math.min(10, Math.max(4, feinGpuConcurrency()), Math.max(1, totalLessons));
      const perLessonStepCap = Math.max(4, Math.ceil(feinGpuConcurrency() / 3));

      const consumerPromise = Promise.allSettled(
        Array.from({ length: voiceConcurrency }, async () => {
          while (!fatalError) {
            const i = await popReady();
            if (i === null) break;
            if (resolvedLessons[i]) continue;
            let draft = orderedDrafts[i];
            if (!draft) continue;
            const num = i + 1;
            const item = flatQueue[i];
            const totalSteps = countScriptSteps(draft.script);
            if (!voicingStartedAt) voicingStartedAt = Date.now();
            progressMap[item.lessonPlan.id] = {
              ...progressMap[item.lessonPlan.id],
              stage: 'voicing',
              doneSteps: 0,
              totalSteps,
              startedAt: Date.now(),
            };
            persistProgress(true);

            const render = (script: WhiteboardScript) =>
              buildInteractiveWhiteboardLesson(script, {
                requireCourseDuration: !localCourseFixtures(),
                maxStepConcurrency: perLessonStepCap,
                onProgress: (done, total) => {
                  progressMap[item.lessonPlan.id] = {
                    ...progressMap[item.lessonPlan.id],
                    stage: 'voicing',
                    doneSteps: done,
                    totalSteps: total,
                  };
                  persistProgress(done === 1 || done === total);
                },
              });

            try {
              let built;
              try {
                built = await render(draft.script);
              } catch (error) {
                if (!(error instanceof CourseLectureDurationError)) throw error;
                const target = clamp(Math.round((scriptWordCount(draft.script) * 900) / error.seconds), 1500, 4000);
                const rewritten = await authorLessonScript(
                  blueprint.title,
                  draft.chapterTitle,
                  item.lessonPlan,
                  source,
                  { prev: allTitles[i - 1], next: allTitles[i + 1] },
                  target,
                );
                draft = {
                  ...draft,
                  description: rewritten.description,
                  script: rewritten.script,
                  checkpoints: rewritten.checkpoints,
                };
                orderedDrafts[i] = draft;
                saveJobDraftScripts(
                  jobId,
                  orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d)),
                );
                progressMap[item.lessonPlan.id] = {
                  ...progressMap[item.lessonPlan.id],
                  doneSteps: 0,
                  totalSteps: countScriptSteps(draft.script),
                };
                try {
                  built = await render(draft.script);
                } catch (retryError) {
                  if (retryError instanceof CourseLectureDurationError) {
                    throw new CourseLectureDurationError(retryError.seconds, draft.title);
                  }
                  throw retryError;
                }
              }

              const checkpoints = buildCheckpoints(
                draft.checkpoints,
                built.boardEnds,
                built.stepTimings,
                built.duration,
              );
              const lessonId =
                refsByDraft.get(i)?.lessonId ?? `ai-${cleanCode.toLowerCase()}-${num}-${randomUUID().slice(0, 6)}`;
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
                voiceCode: DEFAULT_FEIN_VOICE_ID,
                whiteboard: draft.script,
                stepTimings: built.stepTimings,
                boardEnds: built.boardEnds,
                feinVoiceVersion: built.feinVoiceVersion,
                transcriptRenderedSignature: computeTranscriptSignature(built.segments),
              };
              if (legacyLessonIds.has(lessonId)) forceSaveLessonAudioRepair(lesson);
              else saveLesson(lesson, true);

              const ref: CourseJobLessonRef = {
                lessonId,
                chapterIndex: draft.chapterIndex,
                chapterTitle: draft.chapterTitle,
                title: lesson.title,
                duration: lesson.duration,
                checkpointCount: checkpoints.length,
                boardCount: draft.script.boards.length,
                draftIndex: i,
              };
              resolvedLessons[i] = { ref, lesson, draft };
              refsByDraft.set(i, ref);
              const finalSteps = countScriptSteps(draft.script);
              progressMap[item.lessonPlan.id] = {
                ...progressMap[item.lessonPlan.id],
                stage: 'done',
                doneSteps: finalSteps,
                totalSteps: finalSteps,
                finishedAt: Date.now(),
                durationSec: lesson.duration,
              };
              persistProgress(true, { ttsEngineNote: undefined });
              await flushDatabaseCloudSyncNow().catch(() => {});
            } catch (err) {
              progressMap[item.lessonPlan.id] = {
                ...progressMap[item.lessonPlan.id],
                stage: 'failed',
                error: err instanceof Error ? err.message : String(err),
              };
              if (!fatalError) fatalError = err;
              persistProgress(true);
              wakeConsumers();
              throw err;
            }
          }
        }),
      );

      const [prodResults, consResults] = await Promise.all([producerPromise, consumerPromise]);
      for (const r of [...prodResults, ...consResults]) {
        if (r.status === 'rejected') throw r.reason;
      }
      if (fatalError) throw fatalError;

      const drafts = orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d));
      saveJobDraftScripts(jobId, drafts);

      const allItems = resolvedLessons.filter((x): x is NonNullable<typeof x> => x !== null);
      let previous: LMSCourse | undefined;
      try {
        previous = getLMSCourse(courseId);
      } catch (error) {
        if (!(error instanceof AppError && error.status === 404)) throw error;
      }
      const course = {
        ...buildGeneratedCourseSnapshot(courseId, cleanCode, runTag, blueprint, drafts.length, allItems),
        ...(previous ? { bannerUrl: previous.bannerUrl, bannerSource: previous.bannerSource } : {}),
      };
      saveLMSCourse(course);
      await flushDatabaseCloudSyncNow(courseTasksEnabled());
      job = await addCourseCover(job);

      job = saveJob({
        ...job,
        status: 'completed',
        completedLessons: allItems.length,
        lessons: allItems.map((x) => x.ref),
        lessonProgress: { ...progressMap },
        chapterCount: course.sections.length,
        percent: 100,
        currentStep: `Đã hoàn tất ${drafts.length} bài giảng.`,
      });
      if (job.autoPublish) {
        publishGeneratedCourseJob(jobId);
        job = saveJob({
          ...job,
          currentStep: `Đã tự động hoàn tất và xuất bản ${drafts.length} bài giảng (vẫn có thể chỉnh sửa mọi nội dung).`,
        });
      }
      await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());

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
      return;
    }

    // =========================================================================
    // MANUAL GATE 2 MODE: Script all lectures first and pause at `script_review`
    // =========================================================================
    let nextCursor = 0;
    const workers = await Promise.allSettled(
      Array.from({ length: scriptConcurrency }, async () => {
        while (nextCursor < flatQueue.length) {
          const qIdx = nextCursor++;
          if (orderedDrafts[qIdx]) continue;
          const item = flatQueue[qIdx];

          progressMap[item.lessonPlan.id] = {
            ...progressMap[item.lessonPlan.id],
            stage: 'scripting',
            startedAt: Date.now(),
          };
          const startLatest = getCourseJob(jobId);
          const startSummary = summarizeLessonProgress(progressMap, totalLessons, startLatest.percent, {
            mode: 'scripting_only',
          });
          job = saveJob({
            ...startLatest,
            completedLessons: completedScriptCount,
            percent: startSummary.percent,
            currentStep: startSummary.currentStep,
            lessonProgress: { ...progressMap },
          });

          const authored = localCourseFixtures()
            ? { ...fallbackScript(blueprint.title, item.chapterTitle, item.lessonPlan), modelUsed: 'local-structured' }
            : await authorLessonScript(
                blueprint.title, item.chapterTitle, item.lessonPlan, source,
                { prev: allTitles[qIdx - 1], next: allTitles[qIdx + 1] },
              );

          orderedDrafts[qIdx] = {
            lectureId: item.lessonPlan.id,
            chapterIndex: item.cIdx,
            chapterTitle: item.chapterTitle,
            title: item.lessonPlan.title,
            description: authored.description,
            script: authored.script,
            checkpoints: authored.checkpoints,
          };
          completedScriptCount++;
          saveJobDraftScripts(
            jobId,
            orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d)),
          );
          progressMap[item.lessonPlan.id] = {
            ...progressMap[item.lessonPlan.id],
            stage: 'script_ready',
            totalSteps: countScriptSteps(authored.script),
            finishedAt: Date.now(),
          };
          const doneLatest = getCourseJob(jobId);
          const doneSummary = summarizeLessonProgress(progressMap, totalLessons, doneLatest.percent, {
            mode: 'scripting_only',
          });
          job = saveJob({
            ...doneLatest,
            activeModel: authored.modelUsed,
            completedLessons: completedScriptCount,
            percent: doneSummary.percent,
            currentStep: doneSummary.currentStep,
            lessonProgress: { ...progressMap },
          });
          await flushDatabaseCloudSyncNow().catch(() => {});
        }
      }),
    );

    for (const worker of workers) {
      if (worker.status === 'rejected') throw worker.reason;
    }
    const drafts = orderedDrafts.filter((d): d is AuthoredLectureDraft => Boolean(d));
    saveJobDraftScripts(jobId, drafts);

    job = saveJob({
      ...job,
      status: 'script_review',
      completedLessons: drafts.length,
      percent: 58,
      lessonProgress: { ...progressMap },
      currentStep: `Đã soạn xong lời giảng cho ${drafts.length} bài.`,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});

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
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Không thể biên soạn kịch bản bài giảng.';
    if (runAutoVoice) {
      recordVoicingFailure(getCourseJob(jobId), err, msg);
    } else {
      saveJob({ ...getCourseJob(jobId), status: 'failed', currentStep: `Gặp lỗi: ${msg}`, error: msg });
    }
    await flushDatabaseCloudSyncNow().catch(() => {});
  }
}

/**
 * GATE 2 APPROVAL -> GATE 3 START:
 * Teacher approves (or edits) the generated transcripts/scripts -> System runs GPU TTS voiceover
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
  }

  if (!drafts.length) {
    throw new AppError('Không tìm thấy kịch bản bài giảng để lồng tiếng.', 400);
  }

  if (!localCourseFixtures()) {
    for (const draft of drafts) {
      const issue = scriptDepthIssue(draft.script);
      if (issue) throw new AppError(`Bài «${draft.title}»: ${issue}`, 422);
    }
  }
  saveJobDraftScripts(jobId, drafts);
  const updated = saveJob({
    ...job,
    status: 'voicing',
    voiceCode: DEFAULT_FEIN_VOICE_ID,
    totalLessons: drafts.length,
    completedLessons: 0,
    percent: 60,
    error: undefined,
    currentStep: `Bước 3/3 · Đã duyệt lời giảng! Đang lồng tiếng Khánh Linh & dựng bảng trắng tương tác 60fps cho ${drafts.length} bài…`,
  });

  if (!courseTasksEnabled()) spawnRunnerForActiveJob(updated);
  return updated;
}

async function runVoicingPhase(jobId: string) {
  let job = getCourseJob(jobId);
  const blueprint = job.proposedPlan;
  const drafts = getJobDraftScripts(jobId);
  if (!blueprint || !drafts.length) return;

  try {
    if (!localCourseFixtures()) {
      for (const draft of drafts) {
        const issue = scriptDepthIssue(draft.script);
        if (issue) throw new AppError(`Bài «${draft.title}»: ${issue} Hãy tạo lại khoá học từ PDF.`, 422);
      }
    }
    const cleanCode =
      (blueprint.code || 'AICourse').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20) || 'AICourse';
    const runTag = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${job.id.slice(0, 4)}`;
    const courseId = job.courseId || `course-v1:SoDiTEC+${cleanCode}+${runTag}`;

    const refsByDraft = new Map(job.lessons.map((ref, index) => [ref.draftIndex ?? index, ref]));
    const legacyLessonIds = new Set<string>();
    // Reuse verified lessons and keep the ID of any existing lesson that needs new audio.
    const resolvedLessons: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft } | null> =
      drafts.map((draft, idx) => {
        const candidate = refsByDraft.get(idx);
        if (!candidate?.lessonId) return null;
        try {
          const existingLesson = getLesson(candidate.lessonId);
          if ((!localCourseFixtures() && !isCourseLectureDuration(existingLesson.duration)) || !existingLesson.feinVoiceVersion && !(process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1' && !courseTasksEnabled())) {
            legacyLessonIds.add(existingLesson.id);
            return null;
          }
          if (JSON.stringify(existingLesson.whiteboard) !== JSON.stringify(draft.script)) {
            legacyLessonIds.add(existingLesson.id);
            return null;
          }
          return { ref: { ...candidate, draftIndex: idx }, lesson: existingLesson, draft };
        } catch {
          return null;
        }
      });

    let completed = resolvedLessons.filter(Boolean).length;
    job = saveJob({
      ...job,
      status: 'voicing',
      error: undefined,
      courseId,
      totalLessons: drafts.length,
      completedLessons: completed,
      lessons: [...refsByDraft].map(([draftIndex, ref]) => ({ ...ref, draftIndex })),
    });

    const buildCourseSnapshot = (
      items: Array<{ ref: CourseJobLessonRef; lesson: Lesson; draft: AuthoredLectureDraft }>,
    ): LMSCourse => {
      const sectionsByChapter = new Map<number, CourseSection>();
      for (const { lesson, draft } of items) {
        let section = sectionsByChapter.get(draft.chapterIndex);
        if (!section) {
          section = {
            id: `sec-${randomUUID().slice(0, 8)}`,
            title: draft.chapterTitle,
            hideFromLearners: false,
            subsections: [],
          };
          sectionsByChapter.set(draft.chapterIndex, section);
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
                  html: `<p>${escapeCourseHtml(lesson.description)}</p><ul>${draft.script.boards
                    .map(
                      (b) =>
                        `<li><strong>${b.kind === 'example' ? 'Ví dụ' : b.kind === 'summary' ? 'Tóm tắt' : 'Lý thuyết'}:</strong> ${escapeCourseHtml(b.title)}</li>`,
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
        overviewHtml: `<section><h2>${escapeCourseHtml(blueprint.title)}</h2><p>${escapeCourseHtml(blueprint.shortDescription)}</p><p>Khoá học gồm ${sections.length} chương · ${drafts.length} bài giảng bảng trắng tương tác cùng trợ lý Fein.</p></section>`,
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

    const lecturePlans = blueprint.chapters.flatMap((chapter) => chapter.lessons);
    const pendingDraftIndices = drafts.map((_, idx) => idx).filter((idx) => !resolvedLessons[idx]);
    const voicingStartedAt = job.voicingStartedAt || Date.now();

    const progressMap: Record<string, LessonProgressItem> = {};
    drafts.forEach((draft, idx) => {
      const steps = countScriptSteps(draft.script);
      const resolved = resolvedLessons[idx];
      progressMap[draft.lectureId] = {
        lectureId: draft.lectureId,
        index: idx + 1,
        chapterIndex: draft.chapterIndex,
        chapterTitle: draft.chapterTitle,
        title: draft.title,
        stage: resolved ? 'done' : 'script_ready',
        doneSteps: resolved ? steps : 0,
        totalSteps: steps,
        durationSec: resolved?.lesson.duration,
      };
    });

    let lastPersistAt = 0;
    const persistVoicingProgress = (force = false, extra: Partial<CourseGenerationJob> = {}) => {
      const now = Date.now();
      if (!force && now - lastPersistAt < 1_500) return;
      lastPersistAt = now;
      const latest = getCourseJob(jobId);
      const summary = summarizeLessonProgress(progressMap, drafts.length, latest.percent, {
        mode: 'voicing_only',
        voicingStartedAt,
      });
      job = saveJob({
        ...latest,
        courseId,
        completedLessons: summary.doneCount,
        percent: summary.percent,
        currentStep: summary.currentStep,
        lessonProgress: { ...progressMap },
        voicingStartedAt,
        lessons: [...refsByDraft].sort(([a], [b]) => a - b).map(([, ref]) => ref),
        ...extra,
      });
    };

    persistVoicingProgress(true);

    // Continuous Sliding-Window Worker Pool (zero batch-of-10 barrier!)
    const voiceConcurrency = Math.min(10, Math.max(4, feinGpuConcurrency()), Math.max(1, pendingDraftIndices.length));
    const perLessonStepCap = Math.max(4, Math.ceil(feinGpuConcurrency() / 3));
    let queueCursor = 0;

    const voiceWorkers = await Promise.allSettled(
      Array.from({ length: Math.max(1, voiceConcurrency) }, async () => {
        while (queueCursor < pendingDraftIndices.length) {
          const i = pendingDraftIndices[queueCursor++];
          let draft = drafts[i];
          const num = i + 1;
          const totalSteps = countScriptSteps(draft.script);

          progressMap[draft.lectureId] = {
            ...progressMap[draft.lectureId],
            stage: 'voicing',
            doneSteps: 0,
            totalSteps,
            startedAt: Date.now(),
          };
          persistVoicingProgress(true);

          const render = (script: WhiteboardScript) => buildInteractiveWhiteboardLesson(script, {
            requireCourseDuration: !localCourseFixtures(),
            maxStepConcurrency: perLessonStepCap,
            onProgress: (done, total) => {
              progressMap[draft.lectureId] = {
                ...progressMap[draft.lectureId],
                stage: 'voicing',
                doneSteps: done,
                totalSteps: total,
              };
              persistVoicingProgress(done === 1 || done === total);
            },
          });

          let built;
          try {
            built = await render(draft.script);
          } catch (error) {
            if (!(error instanceof CourseLectureDurationError)) throw error;
            const plan = lecturePlans.find((entry) => entry.id === draft.lectureId);
            if (!job.autonomous || !plan) {
              throw new CourseLectureDurationError(error.seconds, draft.title);
            }
            const target = clamp(Math.round(scriptWordCount(draft.script) * 900 / error.seconds), 1500, 4000);
            const rewritten = await authorLessonScript(
              blueprint.title, draft.chapterTitle, plan, getJobSource(jobId),
              { prev: drafts[i - 1]?.title, next: drafts[i + 1]?.title }, target,
            );
            draft = { ...draft, description: rewritten.description, script: rewritten.script, checkpoints: rewritten.checkpoints };
            drafts[i] = draft;
            saveJobDraftScripts(jobId, drafts);
            progressMap[draft.lectureId] = {
              ...progressMap[draft.lectureId],
              doneSteps: 0,
              totalSteps: countScriptSteps(draft.script),
            };
            try {
              built = await render(draft.script);
            } catch (retryError) {
              if (retryError instanceof CourseLectureDurationError) {
                throw new CourseLectureDurationError(retryError.seconds, draft.title);
              }
              throw retryError;
            }
          }

          const checkpoints = buildCheckpoints(
            draft.checkpoints,
            built.boardEnds,
            built.stepTimings,
            built.duration,
          );

          const lessonId = refsByDraft.get(i)?.lessonId ?? `ai-${cleanCode.toLowerCase()}-${num}-${randomUUID().slice(0, 6)}`;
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
            voiceCode: DEFAULT_FEIN_VOICE_ID,
            whiteboard: draft.script,
            stepTimings: built.stepTimings,
            boardEnds: built.boardEnds,
            feinVoiceVersion: built.feinVoiceVersion,
            transcriptRenderedSignature: computeTranscriptSignature(built.segments),
          };
          if (legacyLessonIds.has(lessonId)) forceSaveLessonAudioRepair(lesson);
          else saveLesson(lesson, true);

          const ref: CourseJobLessonRef = {
            lessonId,
            chapterIndex: draft.chapterIndex,
            chapterTitle: draft.chapterTitle,
            title: lesson.title,
            duration: lesson.duration,
            checkpointCount: checkpoints.length,
            boardCount: draft.script.boards.length,
            draftIndex: i,
          };
          resolvedLessons[i] = { ref, lesson, draft };
          completed = resolvedLessons.filter(Boolean).length;
          refsByDraft.set(i, ref);

          const finalSteps = countScriptSteps(draft.script);
          progressMap[draft.lectureId] = {
            ...progressMap[draft.lectureId],
            stage: 'done',
            doneSteps: finalSteps,
            totalSteps: finalSteps,
            finishedAt: Date.now(),
            durationSec: lesson.duration,
          };
          persistVoicingProgress(true, { ttsEngineNote: undefined });
          await flushDatabaseCloudSyncNow().catch(() => {});
        }
      }),
    );

    for (const worker of voiceWorkers) {
      if (worker.status === 'rejected') throw worker.reason;
    }

    const allItems = resolvedLessons.filter((x): x is NonNullable<typeof x> => x !== null);
    let previous: LMSCourse | undefined;
    try {
      previous = getLMSCourse(courseId);
    } catch (error) {
      if (!(error instanceof AppError && error.status === 404)) throw error;
    }
    const course = {
      ...buildGeneratedCourseSnapshot(courseId, cleanCode, runTag, blueprint, drafts.length, allItems),
      ...(previous ? { bannerUrl: previous.bannerUrl, bannerSource: previous.bannerSource } : {}),
    };
    saveLMSCourse(course);
    await flushDatabaseCloudSyncNow(courseTasksEnabled());
    job = await addCourseCover(job);

    job = saveJob({
      ...job,
      status: 'completed',
      completedLessons: allItems.length,
      lessons: allItems.map((x) => x.ref),
      lessonProgress: { ...progressMap },
      chapterCount: course.sections.length,
      percent: 100,
      currentStep: `Đã hoàn tất ${drafts.length} bài giảng.`,
    });
    if (job.autoPublish) {
      publishGeneratedCourseJob(jobId);
      job = saveJob({
        ...job,
        currentStep: `Đã tự động hoàn tất và xuất bản ${drafts.length} bài giảng (vẫn có thể chỉnh sửa mọi nội dung).`,
      });
    }
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());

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
    if (err instanceof CourseLectureDurationError && !job.autonomous) {
      saveJob({ ...job, status: 'script_review', currentStep: msg, error: msg });
    } else {
      recordVoicingFailure(getCourseJob(jobId), err, msg);
    }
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
  const voice = DEFAULT_FEIN_VOICE_ID;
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

  const built = await buildInteractiveWhiteboardLesson(script, {
    requireCourseDuration: Boolean(existing.courseId && isCourseLectureDuration(existing.duration)),
  });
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
    feinVoiceVersion: built.feinVoiceVersion,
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
    if (!localCourseFixtures() && !isCourseLectureDuration(l.duration)) {
      throw new AppError(`Bài «${l.title}» cần có video dài 10–20 phút trước khi xuất bản.`, 409);
    }
    if (!l.feinVoiceVersion && !(process.env.ROLEFLIP_FORCE_LOCAL_TTS === '1' && !courseTasksEnabled())) {
      throw new AppError(`Bài «${l.title}» cần được lồng tiếng bằng giọng Khánh Linh trước khi xuất bản.`, 409);
    }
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
  return transaction(() => {
    const publishedLessons = lessons.map((lesson) =>
      lesson.published ? lesson : saveLesson({ ...lesson, published: true }, false),
    );
    saveLMSCourse(next);
    return { course: next, publishedLessons };
  });
}
