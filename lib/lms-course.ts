import { safeHtml, safeUrl } from './safe-html';
import { AppError } from './store';
import type {
  CourseSection,
  CourseSubsection,
  DiscussionPost,
  EnrollmentTrack,
  LMSCourse,
  ProblemData,
  TimedExamAttempt,
  UnitComponent,
} from './lms-types';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/* ---------- What a learner may receive ---------- */

/** What a course card shows. The catalogue never needs the lessons themselves. */
export type CourseCard = Pick<
  LMSCourse,
  | 'id' | 'org' | 'number' | 'title' | 'shortDescription' | 'bannerUrl' | 'bannerSource' | 'pacing' | 'startDate'
  | 'published' | 'invitationOnly' | 'enrollmentTracks'
> & { units: number; roleflip: number };

export function courseCard(course: LMSCourse): CourseCard {
  const visible = learnerSections(course).flatMap((s) => s.subsections.flatMap((sub) => sub.units));
  const { id, org, number, title, shortDescription, bannerUrl, bannerSource, pacing, startDate, published, invitationOnly, enrollmentTracks } = course;
  return {
    id, org, number, title, shortDescription, bannerUrl, bannerSource, pacing, startDate, published, invitationOnly, enrollmentTracks,
    units: visible.length,
    roleflip: visible.flatMap((u) => u.components).filter((c) => c.type === 'roleflip').length,
  };
}

function learnerProblem(problem: ProblemData): ProblemData {
  const { kind, locationId, weight, maxAttempts, showAnswer, shuffleChoices, fixedIndices, promptHtml, choices } = problem;
  return {
    kind, locationId, weight, maxAttempts, showAnswer, shuffleChoices, fixedIndices, promptHtml, choices,
    ...(problem.dropdownOptions
      ? { dropdownOptions: problem.dropdownOptions.map((o) => ({ label: o.label, options: o.options, correct: '' })) }
      : {}),
    ...(showAnswer === 'always' && problem.explanation ? { explanation: problem.explanation } : {}),
  };
}

function learnerComponent(component: UnitComponent): UnitComponent {
  return {
    ...component,
    ...(component.problem ? { problem: learnerProblem(component.problem) } : {}),
    ...(component.coderunner
      ? {
          coderunner: {
            ...component.coderunner,
            solutionCode: '',
            testCases: component.coderunner.showTestCaseInfo === 'none' ? [] : component.coderunner.testCases,
          },
        }
      : {}),
  };
}

/** An exam's questions appear only after its clock has started. */
export function learnerSubsection(subsection: CourseSubsection, attempt?: TimedExamAttempt): CourseSubsection {
  const waiting = Boolean(subsection.timedExamMinutes) && (!attempt || attempt.status === 'reset');
  return {
    ...subsection,
    units: subsection.units
      .filter((u) => u.published && !u.hideFromLearners)
      .map((u) => ({ ...u, components: waiting ? [] : u.components.map(learnerComponent) })),
  };
}

function learnerSections(course: LMSCourse, attempts: TimedExamAttempt[] = []): CourseSection[] {
  return course.sections
    .filter((s) => !s.hideFromLearners)
    .map((s) => ({
      ...s,
      subsections: s.subsections
        .filter((sub) => !sub.hideFromLearners)
        .map((sub) => learnerSubsection(sub, attempts.find((a) => a.subsectionId === sub.id))),
    }));
}

/** The course without answer keys, hidden lessons, exam keys and staff contacts. */
export function learnerCourse(course: LMSCourse, attempts: TimedExamAttempt[] = []): LMSCourse {
  return {
    ...course,
    team: [],
    cohorts: [],
    contentGroups: [],
    uploadedFiles: [],
    advancedSettings: {
      ...course.advancedSettings,
      whitelistIps: [],
      sebConfig: { ...course.advancedSettings.sebConfig, browserKey: '', configKey: '', whitelistPaths: [], blacklistChapters: [] },
    },
    sections: learnerSections(course, attempts),
  };
}

/** Classmates see a name, never the student ID or email behind it. */
export function learnerPost(post: DiscussionPost): DiscussionPost {
  return { ...post, authorId: '' };
}

/* ---------- What a lecturer may save ---------- */

const COMPONENT_TYPES = new Set([
  'html', 'pdf', 'audio', 'video', 'roleflip', 'problem', 'coderunner', 'ora', 'library_block', 'quiz_navigation',
  'exam_result', 'zoom_lti', 'scorm',
]);
const PROBLEM_KINDS = new Set([
  'multiple_choice', 'checkbox_halves', 'dropdown', 'text_input', 'numerical', 'random_python', 'drag_drop', 'staff_graded',
]);
const TRACKS: EnrollmentTrack[] = ['audit', 'honor', 'verified', 'professional'];

function invalid(what: string): never {
  throw new AppError(`Dữ liệu khoá học chưa hợp lệ: ${what}.`, 400);
}
function text(value: unknown, what: string, max = 200_000): string {
  if (typeof value !== 'string' || value.length > max) invalid(what);
  return value;
}
function id(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) invalid(`thiếu mã của ${what}`);
  return value;
}
function list(value: unknown, what: string, max = 500): Json[] {
  if (!Array.isArray(value) || value.length > max || !value.every(isObject)) invalid(what);
  return value as Json[];
}
function strings(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || value.length > 1000 || !value.every((v) => typeof v === 'string')) invalid(what);
  return value as string[];
}
function amount(value: unknown, what: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) invalid(what);
  return value;
}

function checkProblem(problem: Json, title: string): void {
  if (!PROBLEM_KINDS.has(String(problem.kind))) invalid(`loại câu hỏi trong «${title}»`);
  id(problem.locationId, `câu hỏi «${title}»`);
  text(problem.promptHtml, `đề bài «${title}»`);
  amount(problem.weight, `điểm của «${title}»`, 0, 1000);
  if (problem.maxAttempts !== null) amount(problem.maxAttempts, `số lần nộp của «${title}»`, 1, 1000);
  if (problem.kind === 'multiple_choice' || problem.kind === 'checkbox_halves') {
    const choices = strings(problem.choices, `phương án của «${title}»`);
    if (choices.length < 2 || choices.some((c) => !c.trim())) invalid(`«${title}» cần ít nhất hai phương án có nội dung`);
    const correct = problem.kind === 'multiple_choice' ? [problem.correctIndex] : problem.correctIndices;
    const inRange = (i: unknown) => Number.isInteger(i) && Number(i) >= 0 && Number(i) < choices.length;
    if (!Array.isArray(correct) || !correct.length || !correct.every(inRange)) invalid(`đáp án đúng của «${title}»`);
  }
  if (problem.kind === 'numerical') amount(problem.expectedNumber, `đáp số của «${title}»`, -1e15, 1e15);
  if (problem.kind === 'dropdown') {
    for (const option of list(problem.dropdownOptions, `ô chọn của «${title}»`, 50)) {
      if (!strings(option.options, `ô chọn của «${title}»`).includes(String(option.correct))) invalid(`đáp án ô chọn của «${title}»`);
    }
  }
}

function checkSections(value: unknown): void {
  const seen = new Set<string>();
  const unique = (value: unknown, what: string) => {
    const found = id(value, what);
    if (seen.has(found)) invalid(`mã ${what} bị trùng`);
    seen.add(found);
  };
  for (const section of list(value, 'danh sách chương')) {
    unique(section.id, 'chương');
    text(section.title, 'tên chương', 500);
    for (const sub of list(section.subsections, `các bài trong «${section.title}»`)) {
      unique(sub.id, 'bài học');
      text(sub.title, 'tên bài học', 500);
      if (sub.timedExamMinutes != null) amount(sub.timedExamMinutes, `thời gian thi của «${sub.title}»`, 0, 1440);
      for (const unit of list(sub.units, `nội dung của «${sub.title}»`)) {
        unique(unit.id, 'nội dung');
        text(unit.title, 'tên nội dung', 500);
        if (typeof unit.published !== 'boolean') invalid(`trạng thái của «${unit.title}»`);
        for (const component of list(unit.components, `thành phần của «${unit.title}»`)) {
          unique(component.id, 'thành phần');
          const title = text(component.title, 'tên thành phần', 500);
          if (!COMPONENT_TYPES.has(String(component.type))) invalid(`loại thành phần «${title}»`);
          if (component.type === 'problem') {
            if (!isObject(component.problem)) invalid(`câu hỏi «${title}»`);
            checkProblem(component.problem, title);
          }
          if (component.type === 'coderunner' && !isObject(component.coderunner)) invalid(`bài lập trình «${title}»`);
          if (component.type === 'ora') {
            if (!isObject(component.ora)) invalid(`bài tự luận «${title}»`);
            for (const criterion of list(component.ora.rubric, `tiêu chí chấm của «${title}»`, 50)) {
              for (const option of list(criterion.options, `mức điểm của «${title}»`, 50)) amount(option.points, `điểm của «${title}»`, 0, 1000);
            }
          }
        }
      }
    }
  }
}

function sameShape(stored: unknown, next: unknown): boolean {
  if (stored === null || next === null) return true;
  return Array.isArray(stored) === Array.isArray(next) && typeof stored === typeof next;
}

/**
 * Puts a lecturer's edit on top of the stored course. Fields that are missing keep their stored value and
 * malformed ones are refused, because one broken course used to take the whole catalogue down.
 */
export function mergeCourseEdit(stored: LMSCourse, patch: unknown): LMSCourse {
  if (!isObject(patch)) invalid('nội dung trống');
  if (patch.revision !== undefined && patch.revision !== (stored.revision ?? 0)) {
    throw new AppError('Khoá học vừa được lưu ở nơi khác. Hãy tải lại trang trước khi lưu tiếp.', 409);
  }
  const merged: Json = { ...stored };
  for (const [key, before] of Object.entries(stored)) {
    if (!(key in patch) || key === 'id' || key === 'revision') continue;
    const next = patch[key];
    if (!sameShape(before, next) || next === null) invalid(`mục ${key}`);
    merged[key] = isObject(before) && isObject(next) ? { ...before, ...next } : next;
  }
  if (typeof patch.published === 'boolean') merged.published = patch.published;
  if (patch.bannerSource === 'gemini' || patch.bannerSource === 'imagegen') merged.bannerSource = patch.bannerSource;

  if (!text(merged.title, 'tên khoá học', 300).trim()) invalid('tên khoá học không được để trống');
  for (const key of ['startDate', 'endDate', 'enrollmentStart', 'enrollmentEnd']) {
    if (merged[key] && !Number.isFinite(Date.parse(String(merged[key])))) invalid('ngày bắt đầu hoặc kết thúc');
  }
  if (!strings(merged.enrollmentTracks, 'hình thức ghi danh').every((t) => TRACKS.includes(t as EnrollmentTrack))) invalid('hình thức ghi danh');
  const policy = merged.gradingPolicy as Json;
  amount(policy.passCutoff, 'ngưỡng đạt', 0, 1);
  for (const category of list(policy.categories, 'nhóm điểm', 50)) {
    id(category.id, 'nhóm điểm');
    amount(category.weight, 'trọng số', 0, 100);
    amount(category.dropCount, 'số bài bỏ', 0, 100);
  }
  const settings = merged.advancedSettings as Json;
  strings(settings.advancedModules, 'mô-đun nâng cao');
  strings(settings.whitelistIps, 'danh sách IP');
  list(settings.discussionBlackoutDates, 'lịch khoá thảo luận', 100);
  for (const update of list(merged.updates, 'thông báo')) {
    text(update.title, 'tiêu đề thông báo', 500);
    text(update.html, 'nội dung thông báo');
  }
  for (const book of list(merged.textbooks, 'tài liệu')) {
    for (const chapter of list(book.chapters, 'chương tài liệu')) {
      text(chapter.title, 'tên tài liệu', 500);
      text(chapter.url, 'liên kết tài liệu', 2000);
    }
  }
  for (const cohort of list(merged.cohorts, 'nhóm lớp')) strings(cohort.memberIds, 'thành viên nhóm lớp');
  checkSections(merged.sections);
  return merged as unknown as LMSCourse;
}

/** Applied every time a course is read, so text saved before this check existed is safe too. */
export function safeCourseContent(course: LMSCourse): LMSCourse {
  return {
    ...course,
    overviewHtml: safeHtml(course.overviewHtml),
    handoutsHtml: safeHtml(course.handoutsHtml),
    bannerUrl: safeUrl(course.bannerUrl),
    updates: course.updates.map((u) => ({ ...u, html: safeHtml(u.html) })),
    textbooks: course.textbooks.map((b) => ({ ...b, chapters: b.chapters.map((c) => ({ ...c, url: safeUrl(c.url) })) })),
    sections: course.sections.map((s) => ({
      ...s,
      subsections: s.subsections.map((sub) => ({
        ...sub,
        units: sub.units.map((u) => ({
          ...u,
          components: u.components.map((c) => ({
            ...c,
            ...(c.html !== undefined ? { html: safeHtml(c.html) } : {}),
            ...(c.url !== undefined ? { url: safeUrl(c.url) } : {}),
            ...(c.problem ? { problem: { ...c.problem, promptHtml: safeHtml(c.problem.promptHtml) } } : {}),
            ...(c.coderunner ? { coderunner: { ...c.coderunner, prompt: safeHtml(c.coderunner.prompt) } } : {}),
            ...(c.ora ? { ora: { ...c.ora, prompt: safeHtml(c.ora.prompt) } } : {}),
            ...(c.zoomLti ? { zoomLti: { ...c.zoomLti, meetingUrl: safeUrl(c.zoomLti.meetingUrl) } } : {}),
          })),
        })),
      })),
    })),
  };
}