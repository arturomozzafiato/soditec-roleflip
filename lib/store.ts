import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { demo } from './demo';
import { latexDemo } from './latex-demo';
import { dsaLessons } from './dsa-demo';
import { summarize, sampleCohortFor } from './reports';
import type { Lesson, StudentLesson, StudentSession, Turn, TeacherReview } from './types';

export class AppError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

type StoreGlobalState = {
  connection?: DatabaseSync;
  resolvedDataDir?: string;
  snapshotRestorePending?: boolean;
  lessonParseCache: Map<string, { raw: string; parsed: Lesson }>;
};
const gStore = globalThis as typeof globalThis & { __rfStore?: StoreGlobalState };
const storeState: StoreGlobalState = (gStore.__rfStore ??= {
  lessonParseCache: new Map(),
});

export function getDataDirectory(): string {
  if (storeState.resolvedDataDir) return storeState.resolvedDataDir;
  const preferred = resolve(
    process.env.ROLEFLIP_DATA_DIR ||
      (process.env.K_SERVICE ? resolve(tmpdir(), 'roleflip-data') : '.roleflip-data'),
  );
  try {
    mkdirSync(preferred, { recursive: true });
    storeState.resolvedDataDir = preferred;
  } catch {
    const fallback = resolve(tmpdir(), 'roleflip-data');
    mkdirSync(fallback, { recursive: true });
    storeState.resolvedDataDir = fallback;
  }
  return storeState.resolvedDataDir;
}

export function closeDbForRestore() {
  storeState.lessonParseCache.clear();
  if (storeState.connection) {
    try {
      storeState.connection.close();
    } catch {
      // ignore
    }
    storeState.connection = undefined;
  }
}

export function setSnapshotRestorePending(pending: boolean): void {
  storeState.snapshotRestorePending = pending;
}

export function db() {
  if (storeState.snapshotRestorePending) {
    throw new AppError('Kho dữ liệu khóa học tạm thời chưa sẵn sàng. Vui lòng thử lại sau.', 503);
  }
  if (storeState.connection) return storeState.connection;
  const folder = getDataDirectory();
  const d = new DatabaseSync(resolve(folder, 'roleflip.sqlite'));
  d.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS overviews (lesson_id TEXT, sample INTEGER, data TEXT NOT NULL, PRIMARY KEY(lesson_id,sample));
    CREATE TABLE IF NOT EXISTS lessons (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, lesson_id TEXT NOT NULL, owner TEXT NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_by_lesson ON sessions(lesson_id);
    CREATE INDEX IF NOT EXISTS sessions_by_owner ON sessions(owner);
    CREATE TABLE IF NOT EXISTS submissions (session_id TEXT, request_id TEXT, checkpoint TEXT, answer TEXT, PRIMARY KEY(session_id,request_id));`);
  try {
    d.exec("CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(json_extract(data,'$.userId'))");
  } catch (error) {
    // A damaged row only makes lookups slower. It must not keep the site from starting.
    console.error('[RoleFlip] sessions_by_user index', error);
  }
  const shouldSeedFixtures =
    process.env.ROLEFLIP_SEED_DEMO === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (shouldSeedFixtures) {
    d.prepare('INSERT OR IGNORE INTO lessons VALUES (?,?)').run(demo.id, JSON.stringify(demo));
    d.prepare('INSERT OR IGNORE INTO lessons VALUES (?,?)').run(latexDemo.id, JSON.stringify(latexDemo));
    for (const l of dsaLessons) {
      const existingRow = d.prepare('SELECT data FROM lessons WHERE id=?').get(l.id) as { data: string } | undefined;
      if (!existingRow) {
        d.prepare('INSERT INTO lessons VALUES (?,?)').run(l.id, JSON.stringify(l));
      } else {
        try {
          const parsed = JSON.parse(String(existingRow.data)) as Lesson;
          if ((parsed.revision ?? 1) < l.revision) {
            d.prepare('UPDATE lessons SET data=? WHERE id=?').run(JSON.stringify(l), l.id);
          }
        } catch {
          d.prepare('UPDATE lessons SET data=? WHERE id=?').run(JSON.stringify(l), l.id);
        }
      }
    }
  }
  storeState.connection = d;
  return d;
}

export function secret(key: string) {
  const d = db();
  d.prepare('INSERT OR IGNORE INTO config VALUES (?,?)').run(key, randomBytes(24).toString('base64url'));
  return String(d.prepare('SELECT v FROM config WHERE k=?').get(key)?.v);
}

const SEEDED_LESSON_BY_ID = new Map<string, Lesson>([
  [demo.id, demo],
  [latexDemo.id, latexDemo],
  ...dsaLessons.map((l): [string, Lesson] => [l.id, l]),
]);

function parseLessonCached(id: string, rawData: string): Lesson {
  return structuredClone(parseLessonShared(id, rawData));
}

function parseLessonShared(id: string, rawData: string): Lesson {
  const cached = storeState.lessonParseCache.get(id);
  if (cached && cached.raw === rawData) return cached.parsed;
  const parsed = JSON.parse(rawData) as Lesson;
  // Backfill pre-authored 4-option MCQ choiceExplanations for seeded lessons cached in older SQLite snapshots
  const seeded = SEEDED_LESSON_BY_ID.get(id);
  if (seeded && Array.isArray(parsed.checkpoints)) {
    for (const cp of parsed.checkpoints) {
      if (cp.mode === 'apply' && (!cp.choiceExplanations || cp.choiceExplanations.length === 0)) {
        const ref = seeded.checkpoints.find((s) => s.id === cp.id);
        if (
          ref?.choiceExplanations?.length &&
          ref.choices?.length === cp.choices?.length &&
          ref.correctIndex === cp.correctIndex
        ) {
          cp.choiceExplanations = [...ref.choiceExplanations];
        }
      }
    }
  }
  if (storeState.lessonParseCache.size > 200) {
    const oldest = storeState.lessonParseCache.keys().next().value;
    if (oldest) storeState.lessonParseCache.delete(oldest);
  }
  storeState.lessonParseCache.set(id, { raw: rawData, parsed });
  return parsed;
}

export function getLesson(id: string): Lesson {
  const row = db().prepare('SELECT data FROM lessons WHERE id=?').get(id);
  if (!row) throw new AppError('Không tìm thấy bài học.', 404);
  return parseLessonCached(id, String(row.data));
}
export function publicLesson(lesson: Lesson): StudentLesson {
  const {
    id,
    title,
    description,
    duration,
    video,
    checkpoints,
    courseId,
    chapterTitle,
    whiteboard,
    stepTimings,
    boardEnds,
  } = lesson;
  return {
    id,
    title,
    description,
    duration,
    video,
    checkpoints: checkpoints.map(({ id, at, reviewStart, title, mode, prompt, choices }) => ({
      id,
      at,
      reviewStart,
      title,
      mode,
      prompt,
      note: '',
      ...(choices ? { choices } : {}),
    })),
    ...(courseId ? { courseId } : {}),
    ...(chapterTitle ? { chapterTitle } : {}),
    ...(whiteboard ? { whiteboard } : {}),
    ...(stepTimings ? { stepTimings } : {}),
    ...(boardEnds ? { boardEnds } : {}),
  };
}
export function listLessons(): Lesson[] {
  return readLessons().map((lesson) => structuredClone(lesson) as Lesson);
}
/** Every lesson, shared with the cache: for lists and lookups that change nothing. */
export function readLessons(): readonly Readonly<Lesson>[] {
  return db()
    .prepare('SELECT id, data FROM lessons ORDER BY rowid DESC')
    .all()
    .map((r) => parseLessonShared(String(r.id), String(r.data)));
}
export function countLessons(): number {
  return Number(db().prepare('SELECT COUNT(*) AS c FROM lessons').get()?.c ?? 0);
}

/** What the server recorded about a lesson and an editor neither shows nor sends back. */
function withServerFields(edited: Lesson, existing: Lesson): Lesson {
  return existing.feinVoiceVersion && edited.video.src === existing.video.src
    ? { ...edited, feinVoiceVersion: existing.feinVoiceVersion }
    : edited;
}
export function saveLesson(lesson: Lesson, isNew: boolean) {
  if (isNew) {
    db().prepare('INSERT INTO lessons VALUES (?,?)').run(lesson.id, JSON.stringify(lesson));
    import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  } else {
    const expected = lesson.revision;
    const updated = { ...withServerFields(lesson, getLesson(lesson.id)), revision: expected + 1 };
    const result = db()
      .prepare(
        "UPDATE lessons SET data=? WHERE id=? AND json_extract(data,'$.revision')=? AND json_extract(data,'$.published')=0",
      )
      .run(JSON.stringify(updated), lesson.id, expected);
    if (!result.changes)
      throw new AppError('Bản nháp đã thay đổi hoặc đã xuất bản. Hãy mở lại bài học.', 409);
    import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
    return updated;
  }
  return lesson;
}
export function forceUpdateDraftLesson(lesson: Lesson): Lesson {
  const existing = getLesson(lesson.id);
  if (existing.published) {
    throw new AppError('Bài học đã xuất bản không thể ghi đè trực tiếp.', 409);
  }
  const updated: Lesson = {
    ...lesson,
    published: false,
    revision: existing.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  db().prepare('UPDATE lessons SET data=? WHERE id=?').run(JSON.stringify(updated), lesson.id);
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return updated;
}

export function forceSaveLessonAudioRepair(lesson: Lesson): Lesson {
  const existing = getLesson(lesson.id);
  const updated: Lesson = {
    ...lesson,
    published: existing.published,
    revision: existing.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  db().prepare('UPDATE lessons SET data=? WHERE id=?').run(JSON.stringify(updated), lesson.id);
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return updated;
}

export function saveTeacherEditedLesson(lesson: Lesson): Lesson {
  const existing = getLesson(lesson.id);
  if (lesson.revision !== existing.revision)
    throw new AppError('Bài học vừa được sửa ở nơi khác. Hãy mở lại bài để không ghi đè bản mới hơn.', 409);
  const updated: Lesson = {
    ...withServerFields(lesson, existing),
    revision: existing.revision + 1,
    updatedAt: new Date().toISOString(),
  };
  db().prepare('UPDATE lessons SET data=? WHERE id=?').run(JSON.stringify(updated), lesson.id);
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return updated;
}

export function startSession(
  lessonId: string,
  name: string,
  owner: string,
  userMeta?: { userId?: string; userEmail?: string },
): StudentSession {
  if (!getLesson(lessonId).published) throw new AppError('Bài học chưa xuất bản.', 404);
  // Starting over before the first answer reuses the empty attempt.
  const open = findLatestSessionForLesson(lessonId, owner, userMeta?.userId);
  if (open && !open.finishedAt && !open.turns.length && !open.completed.length) {
    return transaction(() => update({ ...open, name, lastPositionSec: 0 }));
  }
  const session: StudentSession = {
    id: randomUUID(),
    lessonId,
    name,
    ...(userMeta?.userId ? { userId: userMeta.userId } : {}),
    ...(userMeta?.userEmail ? { userEmail: userMeta.userEmail } : {}),
    turns: [],
    completed: [],
    finishedAt: null,
  };
  db()
    .prepare('INSERT INTO sessions VALUES (?,?,?,?)')
    .run(session.id, lessonId, owner, JSON.stringify(session));
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return session;
}

export function findLatestSessionForLesson(
  lessonId: string,
  owner?: string,
  userId?: string,
): StudentSession | null {
  if (!owner && !userId) return null;
  const rows = db()
    .prepare(
      "SELECT data FROM sessions WHERE (owner=? OR json_extract(data,'$.userId')=?) AND lesson_id=? ORDER BY rowid DESC",
    )
    .all(owner || '', userId || '', lessonId) as Array<{ data: string }>;
  let fallbackFinished: StudentSession | null = null;
  for (const row of rows) {
    try {
      const parsed = JSON.parse(String(row.data)) as StudentSession;
      if (!parsed.finishedAt) return parsed;
      if (!fallbackFinished) fallbackFinished = parsed;
    } catch {
      // skip malformed row
    }
  }
  return fallbackFinished;
}

export function updateSessionPosition(
  id: string,
  second: number,
  owner?: string,
  userId?: string,
): StudentSession {
  return transaction(() => {
    const s = getSession(id, owner, userId);
    s.lastPositionSec = Math.max(0, Number(second.toFixed(2)));
    return update(s);
  });
}
export function getSession(id: string, owner?: string, userId?: string): StudentSession {
  const row = db().prepare('SELECT owner,data FROM sessions WHERE id=?').get(id);
  if (!row) throw new AppError('Không tìm thấy lượt học trong trình duyệt này.', 404);
  const parsed = JSON.parse(String(row.data)) as StudentSession;
  if (owner !== undefined && row.owner !== owner && !(userId && parsed.userId === userId)) {
    throw new AppError('Không tìm thấy lượt học trong trình duyệt này.', 404);
  }
  return parsed;
}
export function hasActiveSession(owner: string) {
  return !!db()
    .prepare(
      "SELECT 1 FROM sessions WHERE owner=? AND json_extract(data,'$.finishedAt') IS NULL LIMIT 1",
    )
    .get(owner);
}
export function listRecentSessions(owner: string, limit = 3): StudentSession[] {
  return db().prepare('SELECT data FROM sessions WHERE owner=? ORDER BY rowid DESC LIMIT ?')
    .all(owner, Math.min(20, Math.max(0, Math.trunc(limit))))
    .map((row) => JSON.parse(String(row.data)) as StudentSession);
}
export function transaction<T>(fn: () => T) {
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    d.exec('COMMIT');
    import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
    return result;
  } catch (error) {
    d.exec('ROLLBACK');
    throw error;
  }
}
function update(session: StudentSession) {
  db().prepare('UPDATE sessions SET data=? WHERE id=?').run(JSON.stringify(session), session.id);
  return session;
}
export function isReplay(sessionId: string, key: string, checkpoint: string, answer: string) {
  const row = db()
    .prepare('SELECT checkpoint,answer FROM submissions WHERE session_id=? AND request_id=?')
    .get(sessionId, key);
  if (row && (row.checkpoint !== checkpoint || row.answer !== answer))
    throw new AppError('Yêu cầu này đã được dùng cho một câu trả lời khác.', 409);
  return !!row;
}
export function requireNext(session: StudentSession, lesson: Lesson, checkpointId: string) {
  const cp = lesson.checkpoints.find((c) => !session.completed.includes(c.id));
  if (session.finishedAt || !cp || cp.id !== checkpointId)
    throw new AppError('Hãy tiếp tục từ điểm dừng hiện tại.', 409);
  return cp;
}
export function recordTurn(
  owner: string,
  id: string,
  key: string,
  turn: Turn,
  priorCount: number,
  userId?: string,
) {
  return transaction(() => {
    const s = getSession(id, owner, userId);
    if (isReplay(id, key, turn.checkpointId, turn.answer)) return s;
    const cp = requireNext(s, getLesson(s.lessonId), turn.checkpointId);
    if (s.turns.length !== priorCount)
      throw new AppError('Một câu trả lời khác vừa được ghi. Hãy mở lại lượt học.', 409);
    s.turns.push(turn);
    if (turn.evaluation.status === 'understood' || turn.evaluation.unmarked) {
      s.completed.push(turn.checkpointId);
      s.lastPositionSec = Math.max(s.lastPositionSec ?? 0, Number((cp.at + 0.25).toFixed(2)));
    }
    db()
      .prepare('INSERT INTO submissions VALUES (?,?,?,?)')
      .run(id, key, turn.checkpointId, turn.answer);
    return update(s);
  });
}
export function finishSession(id: string, owner: string, userId?: string) {
  return transaction(() => {
    const s = getSession(id, owner, userId);
    if (s.finishedAt) return s;
    if (!getLesson(s.lessonId).checkpoints.every((c) => s.completed.includes(c.id)))
      throw new AppError('Hãy hoàn thành các điểm dừng trước khi kết thúc.', 409);
    s.finishedAt = new Date().toISOString();
    db().prepare('DELETE FROM overviews WHERE lesson_id=? AND sample=0').run(s.lessonId);
    return update(s);
  });
}
export function reviewSession(id: string, checkpointId: string, value: TeacherReview) {
  return transaction(() => {
    const s = getSession(id);
    if (!s.finishedAt || !s.completed.includes(checkpointId))
      throw new AppError('Điểm dừng chưa hoàn thành.');
    s.reviews = { ...s.reviews, [checkpointId]: value };
    // The learner's report shows the lecturer's verdict, not the one before it.
    if (s.personalReport)
      s.personalReport = { ...s.personalReport, ...computePersonalReportMetrics(getLesson(s.lessonId), s) };
    db().prepare('DELETE FROM overviews WHERE lesson_id=? AND sample=0').run(s.lessonId);
    return update(s);
  });
}
export function listFinished(lessonId: string, latestPerOwner = false) {
  // The inbox retains every report. Only class-level statistics deduplicate attempts.
  const seen = new Set<string>();
  const items: StudentSession[] = [];
  for (const row of db()
    .prepare(
      "SELECT owner,data FROM sessions WHERE lesson_id=? AND json_extract(data,'$.finishedAt') IS NOT NULL ORDER BY json_extract(data,'$.finishedAt') DESC,rowid DESC",
    )
    .all(lessonId)) {
    const owner = String(row.owner);
    if (!latestPerOwner || !seen.has(owner)) items.push(JSON.parse(String(row.data)));
    seen.add(owner);
  }
  return items;
}

export function savedOverview(lessonId: string, sample: boolean): ReturnType<typeof summarize> | null {
  const row = db().prepare('SELECT data FROM overviews WHERE lesson_id=? AND sample=?').get(lessonId, Number(sample));
  return row ? JSON.parse(String(row.data)) : null;
}

export function generateOverview(lessonId: string, sample: boolean) {
  return transaction(() => {
    const lesson = getLesson(lessonId);
    if (sample && lesson.id !== demo.id && lesson.id !== latexDemo.id)
      throw new AppError('Lớp minh họa chỉ có trong bài mẫu.');
    const sessions = sample ? sampleCohortFor(lesson.id) : listFinished(lesson.id, true);
    if (!sessions.length) throw new AppError('Chưa có lượt hoàn thành để tổng hợp.', 409);
    const result = summarize(lesson, sessions);
    db()
      .prepare('INSERT OR REPLACE INTO overviews VALUES (?,?,?)')
      .run(lesson.id, Number(sample), JSON.stringify(result));
    return result;
  });
}

/**
 * Adds the AI's comments to `base`, the summary they were written about. That takes seconds, and a learner who
 * finishes meanwhile clears the summary: storing the old numbers again would hide that learner from the class.
 */
export function saveOverview(
  lessonId: string,
  sample: boolean,
  base: ReturnType<typeof summarize>,
  data: ReturnType<typeof summarize>,
): boolean {
  const saved = db()
    .prepare('UPDATE overviews SET data=? WHERE lesson_id=? AND sample=? AND data=?')
    .run(JSON.stringify(data), lessonId, Number(sample), JSON.stringify(base));
  if (!saved.changes) return false;
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return true;
}

export function computePersonalReportMetrics(lesson: Lesson, session: StudentSession) {
  let scored = 0;
  let scoreAcc = 0;
  let roteFlagsCount = 0;
  let deepeningResolvedCount = 0;

  for (const cp of lesson.checkpoints) {
    const turns = session.turns.filter((t) => t.checkpointId === cp.id);
    const review = session.reviews?.[cp.id];
    const finalStatus = review?.status || turns.at(-1)?.evaluation.status || 'developing';
    const hadRote = turns.some((t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase');
    const hadDeepening = turns.some((t) => t.evaluation.deepeningAsked);
    roteFlagsCount += turns.filter((t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase').length;
    if (hadDeepening && finalStatus === 'understood') deepeningResolvedCount++;

    // An answer nobody judged says nothing about the learner until the lecturer reviews it.
    if (turns.at(-1)?.evaluation.unmarked && !review?.status) continue;
    scored++;
    if (finalStatus === 'understood') {
      scoreAcc += hadRote ? 85 : 100;
    } else if (finalStatus === 'developing') {
      scoreAcc += 55;
    } else {
      scoreAcc += 35;
    }
  }

  const masteryScore = scored ? Math.round(scoreAcc / scored) : null;
  const activeRecallLevel: 'deep' | 'solid' | 'needs_review' =
    masteryScore !== null && masteryScore >= 90 && roteFlagsCount === 0
      ? 'deep'
      : masteryScore !== null && masteryScore >= 70
        ? 'solid'
        : 'needs_review';

  return {
    masteryScore,
    activeRecallLevel,
    totalTurns: session.turns.length,
    roteFlagsCount,
    deepeningResolvedCount,
  };
}

export function attachPersonalReport(
  sessionId: string,
  personalReport: NonNullable<StudentSession['personalReport']>,
): StudentSession {
  return transaction(() => {
    const s = getSession(sessionId);
    s.personalReport = personalReport;
    return update(s);
  });
}

export function listLearnerFinishedSessions(
  owner: string | null,
  userId?: string | null,
  limit = 40,
): Array<{ session: StudentSession; lessonTitle: string; duration: number; checkpointCount: number }> {
  if (!owner && !userId) return [];
  const rows = db()
    .prepare(
      "SELECT data FROM sessions WHERE (owner=? OR json_extract(data,'$.userId')=?) AND json_extract(data,'$.finishedAt') IS NOT NULL ORDER BY json_extract(data,'$.finishedAt') DESC, rowid DESC",
    )
    .all(owner || '', userId || '') as Array<{ data: string }>;

  const lessonsById = new Map(readLessons().map((l) => [l.id, l]));
  const out: Array<{ session: StudentSession; lessonTitle: string; duration: number; checkpointCount: number }> = [];
  const seen = new Set<string>();

  for (const r of rows) {
    const s = JSON.parse(String(r.data)) as StudentSession;
    if (seen.has(s.id)) continue;
    const lesson = lessonsById.get(s.lessonId);
    if (!lesson) continue;
    seen.add(s.id);
    out.push({
      session: s,
      lessonTitle: lesson.title,
      duration: lesson.duration,
      checkpointCount: lesson.checkpoints.length,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Lessons one account has finished with Fein, for course progress. */
export function finishedLessonIds(userId: string): Set<string> {
  return new Set(
    db()
      .prepare(
        "SELECT DISTINCT lesson_id FROM sessions WHERE (owner=? OR json_extract(data,'$.userId')=?) AND json_extract(data,'$.finishedAt') IS NOT NULL",
      )
      .all(`user:${userId}`, userId)
      .map((r) => String(r.lesson_id)),
  );
}

export function listAllRecentFinishedReports(limit = 35): Array<{
  session: StudentSession;
  lessonTitle: string;
  courseId?: string;
  checkpointCount: number;
}> {
  const rows = db()
    .prepare(
      "SELECT data FROM sessions WHERE json_extract(data,'$.finishedAt') IS NOT NULL ORDER BY json_extract(data,'$.finishedAt') DESC, rowid DESC LIMIT ?",
    )
    .all(Math.min(100, Math.max(1, limit))) as Array<{ data: string }>;

  const lessonsById = new Map(readLessons().map((l) => [l.id, l]));
  const out: Array<{
    session: StudentSession;
    lessonTitle: string;
    courseId?: string;
    checkpointCount: number;
  }> = [];

  for (const r of rows) {
    const s = JSON.parse(String(r.data)) as StudentSession;
    const lesson = lessonsById.get(s.lessonId);
    if (!lesson) continue;
    out.push({
      session: s,
      lessonTitle: lesson.title,
      courseId: lesson.courseId,
      checkpointCount: lesson.checkpoints.length,
    });
  }
  return out;
}
