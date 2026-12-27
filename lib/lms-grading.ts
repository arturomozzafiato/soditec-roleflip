import type {
  CourseSubsection,
  CourseUnit,
  LMSCourse,
  LMSEnrollment,
  ORAData,
  ProblemData,
  ProblemSubmissionRecord,
  TimedExamAttempt,
  UnitComponent,
} from './lms-types';

export type GradeResult = { score: number; maxScore: number; correct: boolean; message: string };

/** Vietnamese decimals use a comma: "3,14" and "3.14" are the same answer. */
export function parseAnswerNumber(answer: unknown): number {
  const text = String(answer ?? '').trim().replace(/\s/g, '');
  if (!text) return NaN;
  return Number(/^[+-]?\d+,\d+$/.test(text) ? text.replace(',', '.') : text);
}

/** False when the student has not answered yet, so an accidental click does not use up an attempt. */
export function hasAnswer(p: ProblemData, answer: unknown): boolean {
  if (p.kind === 'multiple_choice') {
    return typeof answer === 'number' && Number.isInteger(answer) && answer >= 0 && answer < (p.choices?.length || 0);
  }
  if (p.kind === 'checkbox_halves') return Array.isArray(answer) && answer.length > 0;
  if (p.kind === 'dropdown') {
    const count = p.dropdownOptions?.length || 0;
    return count > 0 && Array.isArray(answer) && Array.from({ length: count }, (_, i) => answer[i]).every((v) => String(v ?? '').trim());
  }
  if (p.kind === 'numerical') return Number.isFinite(parseAnswerNumber(answer));
  return String(answer ?? '').trim().length > 0;
}

export function isAutoGraded(p: ProblemData): boolean {
  return ['multiple_choice', 'checkbox_halves', 'numerical', 'text_input', 'dropdown'].includes(p.kind);
}

export function gradeProblem(p: ProblemData, answer: unknown): GradeResult {
  const maxScore = p.weight;
  const letter = (i: number) => String.fromCharCode(65 + i);
  if (p.kind === 'multiple_choice') {
    const chosen = Number(answer);
    const correct = chosen === p.correctIndex;
    const reasons = p.choiceExplanations;
    let message: string;
    if (correct) {
      const why = reasons?.[chosen]?.trim() || p.explanation?.trim() || 'Bạn đã chọn đúng đáp án.';
      const others = (p.choices || [])
        .map((_, i) => (i !== p.correctIndex && reasons?.[i]?.trim() ? `• ${letter(i)}: ${reasons[i].trim()}` : ''))
        .filter(Boolean)
        .join('\n');
      message = `Chính xác! Đáp án ${letter(chosen)} đúng vì ${why}` + (others ? `\n\nVì sao các phương án khác sai:\n${others}` : '');
    } else {
      const why = reasons?.[chosen]?.trim();
      message = why
        ? `Phương án ${letter(chosen)} chưa chính xác vì ${why} Hãy thử chọn lại nhé!`
        : 'Chưa chính xác. Hãy xem lại gợi ý hoặc đối chiếu bài giảng rồi chọn lại nhé.';
    }
    return { score: correct ? maxScore : 0, maxScore, correct, message };
  }
  if (p.kind === 'checkbox_halves') {
    const expected = new Set(p.correctIndices || []);
    const selected = new Set(Array.isArray(answer) ? (answer as unknown[]).map(Number) : []);
    const mistakes = (p.choices || []).filter((_, i) => expected.has(i) !== selected.has(i)).length;
    const factor = mistakes === 0 ? 1 : mistakes === 1 ? 0.5 : 0;
    return {
      score: Number((maxScore * factor).toFixed(2)),
      maxScore,
      correct: mistakes === 0,
      message:
        mistakes === 0
          ? 'Chính xác 100%!'
          : mistakes === 1
            ? 'Đúng một phần: còn lệch một lựa chọn, được nửa số điểm.'
            : 'Chưa đạt điểm: sai từ hai lựa chọn trở lên.',
    };
  }
  if (p.kind === 'numerical') {
    const value = parseAnswerNumber(answer);
    const expected = p.expectedNumber ?? 0;
    const tolerance = ((p.tolerancePercent ?? 1) / 100) * Math.abs(expected || 1);
    // Decimal fractions are not exact in binary: 3.3 must not miss a limit of 3.3.
    const correct = Number.isFinite(value) && Math.abs(value - expected) <= tolerance + 1e-9;
    return {
      score: correct ? maxScore : 0,
      maxScore,
      correct,
      message: correct ? 'Đáp án số nằm trong sai số cho phép!' : 'Giá trị chưa đúng. Hãy kiểm tra lại phép tính và đơn vị.',
    };
  }
  if (p.kind === 'text_input') {
    const tidy = (text: unknown) => String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const given = tidy(answer);
    const expected = tidy(p.expectedText);
    const correct = Boolean(expected) && (p.caseSensitive ? given === expected : given.toLowerCase() === expected.toLowerCase());
    return { score: correct ? maxScore : 0, maxScore, correct, message: correct ? 'Chính xác!' : 'Chưa khớp với đáp án mẫu.' };
  }
  if (p.kind === 'dropdown') {
    const picked = Array.isArray(answer) ? (answer as unknown[]) : [];
    const options = p.dropdownOptions || [];
    const right = options.filter((o, i) => picked[i] === o.correct).length;
    return {
      score: options.length ? Number(((maxScore * right) / options.length).toFixed(2)) : 0,
      maxScore,
      correct: options.length > 0 && right === options.length,
      message: `Đúng ${right}/${options.length} ô chọn.`,
    };
  }
  return { score: 0, maxScore, correct: false, message: 'Đã ghi nhận bài làm. Giảng viên sẽ chấm.' };
}

export function oraMaxScore(ora: ORAData): number {
  return ora.rubric.reduce((sum, criterion) => sum + Math.max(0, ...criterion.options.map((o) => o.points)), 0);
}

/** Work waiting for a lecturer. Essays saved before `needsGrading` existed wait while they have no scores. */
export function awaitsGrading(s: ProblemSubmissionRecord): boolean {
  return s.needsGrading ?? Boolean(s.oraState && !s.oraState.staffScores);
}

export type FoundComponent = {
  component: UnitComponent;
  unit: CourseUnit;
  subsection: CourseSubsection;
  visible: boolean;
};

export function findComponent(course: LMSCourse, match: (component: UnitComponent) => boolean): FoundComponent | null {
  for (const section of course.sections) {
    for (const subsection of section.subsections) {
      for (const unit of subsection.units) {
        const component = unit.components.find(match);
        if (component) {
          const visible =
            !section.hideFromLearners && !subsection.hideFromLearners && unit.published && !unit.hideFromLearners;
          return { component, unit, subsection, visible };
        }
      }
    }
  }
  return null;
}

export function findSubsection(course: LMSCourse, subsectionId: string): CourseSubsection | undefined {
  return course.sections.flatMap((s) => s.subsections).find((s) => s.id === subsectionId);
}

/** The end of the exam, or null when the clock is not running. */
export function examDeadline(subsection: CourseSubsection, attempt: TimedExamAttempt | undefined): number | null {
  if (!subsection.timedExamMinutes || attempt?.status !== 'in_progress') return null;
  return Date.parse(attempt.startedAt) + (subsection.timedExamMinutes + (attempt.allowanceMinutes || 0)) * 60_000;
}

/** Answers sent in the last second still have to travel to the server. */
export const EXAM_GRACE_MS = 20_000;

/** An exam nobody handed in is over once its time is up, even if the browser was closed. */
export function settledAttempt(course: LMSCourse, attempt: TimedExamAttempt): TimedExamAttempt {
  const subsection = findSubsection(course, attempt.subsectionId);
  const deadline = subsection ? examDeadline(subsection, attempt) : null;
  if (deadline === null || Date.now() <= deadline + EXAM_GRACE_MS) return attempt;
  return { ...attempt, status: 'timed_out', finishedAt: new Date(deadline).toISOString() };
}

function dueTime(date: string | undefined): number {
  if (!date) return NaN;
  // A date without a time means the end of that day in Vietnam.
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T23:59:59+07:00` : date);
}

/** Self-paced courses have no deadlines. Otherwise a personal extension replaces the course's due date. */
export function isPastDue(course: LMSCourse, subsection: CourseSubsection, enrollment: LMSEnrollment | null): boolean {
  if (course.pacing !== 'instructor') return false;
  const due = dueTime(enrollment?.dueExtensions?.[subsection.id]?.newDueDate || subsection.dueDate);
  return Number.isFinite(due) && Date.now() > due;
}

/** The lesson that still has to be finished before this one opens, if any. */
export function missingPrerequisite(
  course: LMSCourse,
  subsection: CourseSubsection,
  state: {
    attempts: TimedExamAttempt[];
    completedUnitIds: string[];
    ratioOf: (subsectionId: string) => number | null;
  },
): CourseSubsection | null {
  if (!course.advancedSettings.enablePrerequisites || !subsection.prerequisiteSubsectionId) return null;
  const required = findSubsection(course, subsection.prerequisiteSubsectionId);
  if (!required) return null;
  if (required.timedExamMinutes) {
    const status = state.attempts.find((a) => a.subsectionId === required.id)?.status;
    return status === 'submitted' || status === 'timed_out' ? null : required;
  }
  const units = required.units.filter((u) => u.published && !u.hideFromLearners);
  const read = units.length > 0 && units.every((u) => state.completedUnitIds.includes(u.id));
  const minimum = (required.prerequisiteMinCompletion ?? subsection.prerequisiteMinCompletion ?? 100) / 100;
  const ratio = state.ratioOf(required.id);
  return read || (ratio !== null && ratio >= minimum) ? null : required;
}