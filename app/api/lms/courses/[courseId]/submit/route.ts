import { currentUser, isTeacher, requireLmsStudentIdentity } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { learnerSubsection } from '@/lib/lms-course';
import {
  examDeadline,
  findComponent,
  findSubsection,
  gradeProblem,
  hasAnswer,
  isAutoGraded,
  isPastDue,
  missingPrerequisite,
  oraMaxScore,
} from '@/lib/lms-grading';
import {
  computeStudentProgress,
  defaultTrack,
  enrollStudent,
  getEnrollment,
  getLMSCourse,
  listExamAttempts,
  listSubmissions,
  saveExamAttempt,
  saveSubmission,
} from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import type { CourseSubsection, ProblemSubmissionRecord } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

const MAX_TEXT = 50_000;

function writtenAnswer(value: unknown, emptyMessage: string): string {
  const text = typeof value === 'string' ? value : '';
  if (!text.trim()) throw new AppError(emptyMessage);
  if (text.length > MAX_TEXT) throw new AppError('Bài làm quá dài. Hãy rút gọn xuống dưới 50.000 ký tự.');
  return text;
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const data = (await body(req)) as Record<string, unknown>;
    const [staff, user, studentId] = await Promise.all([isTeacher(), currentUser(), requireLmsStudentIdentity()]);
    const action = String(data.action || 'problem');

    // Refuses drafts and invitation-only courses. An open course enrolls the student on the first answer.
    const enrollment =
      getEnrollment(id, studentId) ??
      (staff ? null : enrollStudent(id, studentId, user?.name || 'Học viên', user?.email || '', defaultTrack(course)));
    const attempts = listExamAttempts(id, studentId);
    const attemptOf = (subsectionId: string) => attempts.find((a) => a.subsectionId === subsectionId);
    const progress = () => computeStudentProgress(course, studentId);

    /** Lecturers may try everything. Students get the lesson only when it is open to them. */
    const assertOpen = (subsection: CourseSubsection, visible: boolean) => {
      if (staff) return;
      if (!visible) throw new AppError('Không tìm thấy bài này trong khoá học.', 404);
      if (isPastDue(course, subsection, enrollment)) throw new AppError('Bài này đã hết hạn nộp.', 409);
      const ratios = new Map(
        progress().sectionDetails.flatMap((s) => s.subsections.map((x) => [x.id, x.possible > 0 ? x.ratio : null])),
      );
      const required = missingPrerequisite(course, subsection, {
        attempts,
        completedUnitIds: enrollment?.completedUnitIds || [],
        ratioOf: (subsectionId) => ratios.get(subsectionId) ?? null,
      });
      if (required) throw new AppError(`Hãy hoàn thành «${required.title}» trước khi làm bài này.`, 409);
    };

    if (action === 'timed_exam_start' || action === 'timed_exam_finish') {
      const subsection = findSubsection(course, String(data.subsectionId || ''));
      if (!subsection) throw new AppError('Không tìm thấy bài thi này trong khoá học.', 404);
      if (!subsection.timedExamMinutes) throw new AppError('Mục này không phải bài thi tính giờ.');
      const section = course.sections.find((s) => s.subsections.includes(subsection));
      const existing = attemptOf(subsection.id);

      if (action === 'timed_exam_start') {
        assertOpen(subsection, !subsection.hideFromLearners && !section?.hideFromLearners);
        if (existing?.status === 'submitted' || existing?.status === 'timed_out')
          throw new AppError('Lượt thi của bạn đã kết thúc.', 409);
        const attempt =
          existing?.status === 'in_progress'
            ? existing
            : saveExamAttempt({
                courseId: id,
                studentId,
                subsectionId: subsection.id,
                startedAt: new Date().toISOString(),
                finishedAt: null,
                allowanceMinutes: existing?.allowanceMinutes ?? 0,
                lockedSession: false,
                status: 'in_progress',
              });
        // The questions were withheld until now.
        return { attempt, subsection: staff ? subsection : learnerSubsection(subsection, attempt) };
      }

      if (!existing || existing.status === 'reset') throw new AppError('Bạn chưa bắt đầu bài thi này.', 409);
      if (existing.status !== 'in_progress') return { attempt: existing, progress: progress() };
      const deadline = examDeadline(subsection, existing);
      const attempt = saveExamAttempt({
        ...existing,
        finishedAt: new Date().toISOString(),
        status: deadline !== null && Date.now() >= deadline ? 'timed_out' : 'submitted',
      });
      return { attempt, progress: progress() };
    }

    const componentId = String(data.componentId || '');
    const found = findComponent(course, (c) => c.id === componentId);
    if (!found) throw new AppError('Không tìm thấy bài tập này.', 404);
    const { component, subsection } = found;
    assertOpen(subsection, found.visible);
    if (subsection.timedExamMinutes && !staff && attemptOf(subsection.id)?.status !== 'in_progress') {
      throw new AppError(
        attemptOf(subsection.id) && attemptOf(subsection.id)?.status !== 'reset'
          ? 'Lượt thi đã kết thúc nên không nhận thêm câu trả lời.'
          : 'Hãy bấm «Bắt đầu tính giờ làm bài» trước khi trả lời.',
        409,
      );
    }

    const previous = listSubmissions(id, studentId).find((s) => s.componentId === componentId);
    const save = (result: Pick<ProblemSubmissionRecord, 'locationId' | 'answer' | 'score' | 'maxScore' | 'needsGrading' | 'oraState'>) =>
      saveSubmission({
        courseId: id,
        studentId,
        componentId,
        subsectionId: subsection.id,
        attempts: (previous?.attempts || 0) + 1,
        submittedAt: new Date().toISOString(),
        ...result,
      });

    if (action === 'problem' && component.problem) {
      const problem = component.problem;
      if (problem.maxAttempts && (previous?.attempts || 0) >= problem.maxAttempts)
        throw new AppError('Bạn đã dùng hết số lần nộp cho câu hỏi này.', 409);
      if (!hasAnswer(problem, data.answer)) {
        throw new AppError(
          problem.kind === 'numerical'
            ? 'Hãy nhập một số, ví dụ 3,14.'
            : 'Hãy chọn hoặc nhập câu trả lời trước khi nộp.',
        );
      }
      if (JSON.stringify(data.answer).length > MAX_TEXT) throw new AppError('Câu trả lời quá dài.');
      const result = gradeProblem(problem, data.answer);
      const submission = save({
        locationId: problem.locationId,
        answer: data.answer,
        score: result.score,
        maxScore: result.maxScore,
        ...(isAutoGraded(problem) ? {} : { needsGrading: true }),
      });
      return { submission, result, progress: progress() };
    }

    if (action === 'coderunner' && component.coderunner) {
      // This site has no sandbox for student code, so it never claims that the tests ran.
      const submission = save({
        locationId: component.id,
        answer: writtenAnswer(data.code, 'Hãy viết mã nguồn trước khi nộp.'),
        score: 0,
        maxScore: component.coderunner.weight,
        needsGrading: true,
      });
      return { submission, progress: progress() };
    }

    if (action === 'ora' && component.ora) {
      const responseText = writtenAnswer(data.responseText, 'Hãy viết bài làm trước khi nộp.');
      // A new version needs a new grade: the old score belonged to another text.
      const submission = save({
        locationId: component.id,
        answer: responseText,
        score: 0,
        maxScore: oraMaxScore(component.ora),
        needsGrading: true,
        oraState: { step: 'staff', responseText, peerReviewsDone: 0 },
      });
      return { submission, progress: progress() };
    }

    throw new AppError('Loại bài nộp chưa được hỗ trợ.');
  });
}