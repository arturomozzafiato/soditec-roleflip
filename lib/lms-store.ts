import { randomUUID } from 'node:crypto';
import { AppError, db } from './store';
import {
  SEED_COURSES,
  SEED_DISCUSSIONS,
  SEED_ENROLLMENTS,
  SEED_LIBRARIES,
  SEED_SUBMISSIONS,
} from './lms-seed';
import type {
  DiscussionPost,
  EnrollmentTrack,
  LMSCourse,
  LMSEnrollment,
  ProblemSubmissionRecord,
  QuestionLibrary,
  TimedExamAttempt,
} from './lms-types';

let initializedDb: ReturnType<typeof db> | undefined;
function lmsDb() {
  const d = db();
  if (initializedDb === d) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS lms_courses (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lms_libraries (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lms_enrollments (course_id TEXT NOT NULL, student_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(course_id, student_id));
    CREATE TABLE IF NOT EXISTS lms_submissions (course_id TEXT NOT NULL, student_id TEXT NOT NULL, component_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(course_id, student_id, component_id));
    CREATE TABLE IF NOT EXISTS lms_exam_attempts (course_id TEXT NOT NULL, student_id TEXT NOT NULL, subsection_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(course_id, student_id, subsection_id));
    CREATE TABLE IF NOT EXISTS lms_discussions (id TEXT PRIMARY KEY, course_id TEXT NOT NULL, data TEXT NOT NULL);
  `);
  const shouldSeedFixtures =
    process.env.ROLEFLIP_SEED_DEMO === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (shouldSeedFixtures) {
    const insCourse = d.prepare('INSERT OR IGNORE INTO lms_courses VALUES (?,?)');
    for (const c of SEED_COURSES) insCourse.run(c.id, JSON.stringify(c));
    const insLib = d.prepare('INSERT OR IGNORE INTO lms_libraries VALUES (?,?)');
    for (const l of SEED_LIBRARIES) insLib.run(l.id, JSON.stringify(l));
    const insEnroll = d.prepare('INSERT OR IGNORE INTO lms_enrollments VALUES (?,?,?)');
    for (const e of SEED_ENROLLMENTS) insEnroll.run(e.courseId, e.studentId, JSON.stringify(e));
    const insSub = d.prepare('INSERT OR IGNORE INTO lms_submissions VALUES (?,?,?,?)');
    for (const s of SEED_SUBMISSIONS) insSub.run(s.courseId, s.studentId, s.componentId, JSON.stringify(s));
    const insDisc = d.prepare('INSERT OR IGNORE INTO lms_discussions VALUES (?,?,?)');
    for (const p of SEED_DISCUSSIONS) insDisc.run(p.id, p.courseId, JSON.stringify(p));
  }
  initializedDb = d;
  return d;
}

export function purgeAllCoursesAndLessons(): void {
  const d = lmsDb();
  courseCleanCache.clear();
  for (const tbl of [
    'lms_courses',
    'lms_libraries',
    'lms_enrollments',
    'lms_submissions',
    'lms_exam_attempts',
    'lms_discussions',
    'course_jobs',
    'course_job_sources',
    'course_generation_jobs',
    'lessons',
    'sessions',
    'submissions',
    'overviews',
    'notifications',
  ]) {
    try {
      d.exec(`DELETE FROM ${tbl}`);
    } catch {
      // table may not exist yet
    }
  }
}

function stripInVideoQuizText(text: string): string {
  return text
    .replace(/,?\s*<\w+>[^<]*in-?video\s*quiz[^<]*<\/\w+>/gi, '')
    .replace(/in-?video\s*quizzes?/gi, 'điểm dừng đối thoại Fein')
    .replace(/invideoquiz(_v2)?/gi, '');
}

function cleanCourse(course: LMSCourse): LMSCourse {
  let sections = course.sections;
  if (
    course.id === 'course-v1:SoDiTEC+Dsa01+2025_1' &&
    sections.length === 1 &&
    sections[0]?.id === 'sec-1'
  ) {
    const seedDsa = SEED_COURSES.find((c) => c.id === course.id);
    if (seedDsa) sections = seedDsa.sections;
  }
  return {
    ...course,
    shortDescription: stripInVideoQuizText(course.shortDescription),
    overviewHtml: stripInVideoQuizText(course.overviewHtml),
    updates: course.updates.map((u) => ({
      ...u,
      title: stripInVideoQuizText(u.title),
      html: stripInVideoQuizText(u.html),
    })),
    advancedSettings: {
      ...course.advancedSettings,
      advancedModules: course.advancedSettings.advancedModules.filter((m) => m !== 'invideoquiz_v2'),
    },
    sections: sections.map((sec) => ({
      ...sec,
      subsections: sec.subsections.map((sub) => ({
        ...sub,
        units: sub.units.map((unit) => ({
          ...unit,
          components: unit.components.filter((c) => (c.type as string) !== 'invideoquiz'),
        })),
      })),
    })),
  };
}

export function isCoursePublic(course: LMSCourse): boolean {
  if (course.published === false) return false;
  return course.sections.some((s) => !s.hideFromLearners && s.subsections.some((sub) => sub.units.some((u) => u.published)));
}

export function listPublishedLMSCourses(): LMSCourse[] {
  return listLMSCourses().filter(isCoursePublic);
}

const courseCleanCache = new Map<string, { raw: string; cleaned: LMSCourse }>();

function parseCleanCourseCached(id: string, rawData: string): LMSCourse {
  const cached = courseCleanCache.get(id);
  if (cached && cached.raw === rawData) return cached.cleaned;
  const cleaned = cleanCourse(JSON.parse(rawData) as LMSCourse);
  if (courseCleanCache.size > 100) {
    const oldest = courseCleanCache.keys().next().value;
    if (oldest) courseCleanCache.delete(oldest);
  }
  courseCleanCache.set(id, { raw: rawData, cleaned });
  return cleaned;
}

export function listLMSCourses(): LMSCourse[] {
  return lmsDb()
    .prepare('SELECT id, data FROM lms_courses ORDER BY rowid ASC')
    .all()
    .map((r) => parseCleanCourseCached(String(r.id), String(r.data)));
}

export function getLMSCourse(courseId: string): LMSCourse {
  const row = lmsDb().prepare('SELECT data FROM lms_courses WHERE id=?').get(courseId);
  if (!row) throw new AppError('Không tìm thấy khoá học.', 404);
  return parseCleanCourseCached(courseId, String(row.data));
}

export function saveLMSCourse(course: LMSCourse): LMSCourse {
  lmsDb().prepare('INSERT OR REPLACE INTO lms_courses VALUES (?,?)').run(course.id, JSON.stringify(course));
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return course;
}

export function deleteLMSCourse(courseId: string): void {
  const d = lmsDb();
  d.exec('BEGIN IMMEDIATE');
  try {
    const existing = d.prepare('SELECT 1 FROM lms_courses WHERE id=?').get(courseId);
    if (!existing) throw new AppError('Không tìm thấy khoá học.', 404);
    const hasJobs = d.prepare("SELECT 1 FROM sqlite_master WHERE name='course_jobs'").get();
    if (hasJobs) {
      const active = d.prepare(`
        SELECT 1 FROM course_jobs
        WHERE json_extract(data, '$.courseId')=?
          AND json_extract(data, '$.status') IN ('planning','scripting','voicing')
      `).get(courseId);
      if (active) throw new AppError('Khoá học đang xử lý. Vui lòng đợi tiến trình kết thúc trước khi xoá.', 409);
      d.prepare(`
        DELETE FROM course_job_sources WHERE job_id IN
          (SELECT id FROM course_jobs WHERE json_extract(data, '$.courseId')=?)
      `).run(courseId);
      d.prepare("DELETE FROM course_jobs WHERE json_extract(data, '$.courseId')=?").run(courseId);
    }
    const retained = new Map<string, string>();
    for (const course of listLMSCourses()) {
      if (course.id === courseId) continue;
      for (const section of course.sections) {
        for (const subsection of section.subsections) {
          for (const unit of subsection.units) {
            for (const component of unit.components) {
              if (component.roleflipLessonId) retained.set(component.roleflipLessonId, course.id);
            }
          }
        }
      }
    }
    const lessons = d.prepare("SELECT id FROM lessons WHERE json_extract(data, '$.courseId')=?").all(courseId);
    for (const { id } of lessons) {
      const remainingCourse = retained.get(String(id));
      if (remainingCourse) {
        d.prepare("UPDATE lessons SET data=json_set(data, '$.courseId', ?) WHERE id=?").run(remainingCourse, id);
        continue;
      }
      d.prepare('DELETE FROM submissions WHERE session_id IN (SELECT id FROM sessions WHERE lesson_id=?)').run(id);
      d.prepare('DELETE FROM sessions WHERE lesson_id=?').run(id);
      d.prepare('DELETE FROM overviews WHERE lesson_id=?').run(id);
      d.prepare('DELETE FROM lessons WHERE id=?').run(id);
    }
    for (const table of ['lms_enrollments', 'lms_submissions', 'lms_exam_attempts', 'lms_discussions']) {
      d.prepare(`DELETE FROM ${table} WHERE course_id=?`).run(courseId);
    }
    d.prepare('DELETE FROM lms_courses WHERE id=?').run(courseId);
    d.exec('COMMIT');
  } catch (error) {
    d.exec('ROLLBACK');
    throw error;
  }
  courseCleanCache.delete(courseId);
}

export function createLMSCourse(input: {
  title: string;
  org: string;
  number: string;
  run: string;
  pacing?: 'self' | 'instructor';
  rerunFromId?: string;
}): LMSCourse {
  const org = input.org.trim() || 'SoDiTEC';
  const number = input.number.trim().replace(/[^A-Za-z0-9_-]/g, '');
  const run = input.run.trim().replace(/[^A-Za-z0-9_-]/g, '');
  if (!input.title.trim() || !number || !run)
    throw new AppError('Vui lòng nhập đầy đủ Tên môn học, Mã môn học và Mã lớp học.');
  const id = `course-v1:${org}+${number}+${run}`;
  const existing = lmsDb().prepare('SELECT 1 FROM lms_courses WHERE id=?').get(id);
  if (existing) throw new AppError('Khoá học với mã tổ chức/môn/lớp này đã tồn tại.', 409);

  if (input.rerunFromId) {
    const src = structuredClone(getLMSCourse(input.rerunFromId));
    const cloned: LMSCourse = {
      ...src,
      id,
      org,
      number,
      run,
      title: input.title.trim(),
      updates: [],
      cohorts: [],
    };
    return saveLMSCourse(cloned);
  }

  const fresh: LMSCourse = {
    ...structuredClone(SEED_COURSES[0]),
    id,
    org,
    number,
    run,
    title: input.title.trim(),
    shortDescription: 'Khoá học mới được khởi tạo trên SoDiTEC Studio.',
    overviewHtml: `<section class="about"><h2>${input.title.trim()}</h2><p>Mô tả khoá học.</p></section>`,
    bannerUrl: '',
    introVideoId: '',
    pacing: input.pacing || 'self',
    updates: [],
    textbooks: [],
    handoutsHtml: '',
    uploadedFiles: [],
    cohorts: [],
    contentGroups: [],
    sections: [
      {
        id: 'sec-' + randomUUID().slice(0, 8),
        title: 'Chương 1: Mở đầu',
        hideFromLearners: false,
        subsections: [
          {
            id: 'sub-' + randomUUID().slice(0, 8),
            title: '1-1: Giới thiệu',
            gradingCategory: 'hw',
            hideFromLearners: false,
            assessmentVisibility: 'always',
            units: [
              {
                id: 'unit-' + randomUUID().slice(0, 8),
                title: 'Nội dung bài 1',
                published: true,
                hideFromLearners: false,
                restrictedGroupIds: [],
                components: [
                  {
                    id: 'comp-' + randomUUID().slice(0, 8),
                    type: 'html',
                    title: 'Giới thiệu',
                    html: '<p>Soạn nội dung bài giảng tại CMS Studio.</p>',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  return saveLMSCourse(fresh);
}

export function listCourseEnrollments(courseId: string): LMSEnrollment[] {
  return lmsDb()
    .prepare('SELECT data FROM lms_enrollments WHERE course_id=?')
    .all(courseId)
    .map((r) => JSON.parse(String(r.data)) as LMSEnrollment);
}

export function listStudentEnrollments(studentId: string): LMSEnrollment[] {
  return lmsDb()
    .prepare('SELECT data FROM lms_enrollments WHERE student_id=?')
    .all(studentId)
    .map((r) => JSON.parse(String(r.data)) as LMSEnrollment);
}

export function getEnrollment(courseId: string, studentId: string): LMSEnrollment | null {
  const row = lmsDb()
    .prepare('SELECT data FROM lms_enrollments WHERE course_id=? AND student_id=?')
    .get(courseId, studentId);
  return row ? (JSON.parse(String(row.data)) as LMSEnrollment) : null;
}

export function saveEnrollment(e: LMSEnrollment): LMSEnrollment {
  lmsDb()
    .prepare('INSERT OR REPLACE INTO lms_enrollments VALUES (?,?,?)')
    .run(e.courseId, e.studentId, JSON.stringify(e));
  import('./db-cloud-sync').then((m) => m.scheduleDatabaseCloudSync()).catch(() => {});
  return e;
}

export function enrollStudent(
  courseId: string,
  studentId: string,
  studentName: string,
  email: string,
  track: EnrollmentTrack = 'audit',
  byStaff = false,
): LMSEnrollment {
  const course = getLMSCourse(courseId);
  if (course.invitationOnly && !byStaff)
    throw new AppError('Khoá học này ở chế độ Chỉ mời (Invitation Only). Vui lòng liên hệ giảng viên.', 403);
  if (!byStaff && !isCoursePublic(course)) throw new AppError('Khoá học chưa được xuất bản.', 404);
  const existing = getEnrollment(courseId, studentId);
  if (existing) return existing;
  return saveEnrollment({
    courseId,
    studentId,
    studentName,
    email,
    track,
    cohortId: null,
    emailOptIn: true,
    enrolledAt: new Date().toISOString(),
    completedUnitIds: [],
    bookmarkedUnitIds: [],
    dueExtensions: {},
    certificateIssuedAt: null,
  });
}

export function unenrollStudent(courseId: string, studentId: string) {
  lmsDb().prepare('DELETE FROM lms_enrollments WHERE course_id=? AND student_id=?').run(courseId, studentId);
}

export function listSubmissions(courseId: string, studentId?: string): ProblemSubmissionRecord[] {
  const rows = studentId
    ? lmsDb()
        .prepare('SELECT data FROM lms_submissions WHERE course_id=? AND student_id=?')
        .all(courseId, studentId)
    : lmsDb().prepare('SELECT data FROM lms_submissions WHERE course_id=?').all(courseId);
  return rows.map((r) => JSON.parse(String(r.data)) as ProblemSubmissionRecord);
}

export function saveSubmission(sub: ProblemSubmissionRecord): ProblemSubmissionRecord {
  lmsDb()
    .prepare('INSERT OR REPLACE INTO lms_submissions VALUES (?,?,?,?)')
    .run(sub.courseId, sub.studentId, sub.componentId, JSON.stringify(sub));
  return sub;
}

export function listExamAttempts(courseId: string, studentId?: string): TimedExamAttempt[] {
  const rows = studentId
    ? lmsDb()
        .prepare('SELECT data FROM lms_exam_attempts WHERE course_id=? AND student_id=?')
        .all(courseId, studentId)
    : lmsDb().prepare('SELECT data FROM lms_exam_attempts WHERE course_id=?').all(courseId);
  return rows.map((r) => JSON.parse(String(r.data)) as TimedExamAttempt);
}

export function saveExamAttempt(attempt: TimedExamAttempt): TimedExamAttempt {
  lmsDb()
    .prepare('INSERT OR REPLACE INTO lms_exam_attempts VALUES (?,?,?,?)')
    .run(attempt.courseId, attempt.studentId, attempt.subsectionId, JSON.stringify(attempt));
  return attempt;
}

export function listDiscussions(courseId: string): DiscussionPost[] {
  return lmsDb()
    .prepare('SELECT data FROM lms_discussions WHERE course_id=? ORDER BY rowid DESC')
    .all(courseId)
    .map((r) => JSON.parse(String(r.data)) as DiscussionPost);
}

export function saveDiscussion(post: DiscussionPost): DiscussionPost {
  lmsDb()
    .prepare('INSERT OR REPLACE INTO lms_discussions VALUES (?,?,?)')
    .run(post.id, post.courseId, JSON.stringify(post));
  return post;
}

export function listLibraries(): QuestionLibrary[] {
  return lmsDb()
    .prepare('SELECT data FROM lms_libraries ORDER BY rowid ASC')
    .all()
    .map((r) => JSON.parse(String(r.data)) as QuestionLibrary);
}

export function saveLibrary(lib: QuestionLibrary): QuestionLibrary {
  lmsDb().prepare('INSERT OR REPLACE INTO lms_libraries VALUES (?,?)').run(lib.id, JSON.stringify(lib));
  return lib;
}

export function computeStudentProgress(course: LMSCourse, studentId: string) {
  const subs = listSubmissions(course.id, studentId);
  const subByComp = new Map(subs.map((s) => [s.componentId, s]));
  const categories = course.gradingPolicy.categories;

  const sectionDetails = course.sections.map((sec) => {
    const subsections = sec.subsections.map((sub) => {
      let earned = 0;
      let possible = 0;
      for (const u of sub.units) {
        if (!u.published) continue;
        for (const c of u.components) {
          if (c.type === 'problem' && c.problem) {
            possible += c.problem.weight;
            earned += subByComp.get(c.id)?.score ?? 0;
          } else if (c.type === 'coderunner' && c.coderunner) {
            possible += c.coderunner.weight;
            earned += subByComp.get(c.id)?.score ?? 0;
          } else if (c.type === 'ora' && c.ora) {
            const maxOra = c.ora.rubric.reduce((s, r) => s + Math.max(...r.options.map((o) => o.points), 0), 0);
            possible += maxOra;
            earned += subByComp.get(c.id)?.score ?? 0;
          }
        }
      }
      return {
        id: sub.id,
        title: sub.title,
        gradingCategory: sub.gradingCategory,
        earned,
        possible,
        ratio: possible > 0 ? earned / possible : 1,
      };
    });
    return { id: sec.id, title: sec.title, subsections };
  });

  const allSubs = sectionDetails.flatMap((s) => s.subsections);
  let totalWeighted = 0;
  let totalWeight = 0;
  const categoryBreakdown = categories.map((cat) => {
    const items = allSubs.filter((s) => s.gradingCategory === cat.id && s.possible > 0);
    const ratios = items.map((i) => i.ratio).sort((a, b) => a - b);
    const kept = cat.dropCount > 0 ? ratios.slice(Math.min(cat.dropCount, Math.max(0, ratios.length - 1))) : ratios;
    const avg = kept.length ? kept.reduce((a, b) => a + b, 0) / kept.length : 0;
    totalWeighted += avg * cat.weight;
    totalWeight += cat.weight;
    return { ...cat, averagePercent: Math.round(avg * 100), itemCount: items.length };
  });

  const overallPercent = totalWeight > 0 ? Math.round(totalWeighted / (totalWeight / 100)) : 0;
  const passed = overallPercent / 100 >= course.gradingPolicy.passCutoff;
  return { overallPercent, passed, categoryBreakdown, sectionDetails, submissions: subs };
}
