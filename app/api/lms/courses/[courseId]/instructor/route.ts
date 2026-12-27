import { requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import {
  examDeadline,
  findComponent,
  findSubsection,
  gradeProblem,
  isAutoGraded,
  oraMaxScore,
} from '@/lib/lms-grading';
import {
  computeStudentProgress,
  deleteSubmission,
  getEnrollment,
  getLMSCourse,
  listCourseEnrollments,
  listExamAttempts,
  listSubmissions,
  saveEnrollment,
  saveExamAttempt,
  saveSubmission,
} from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import type { TimedExamAttempt } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const enrollments = listCourseEnrollments(id);
    return {
      course,
      enrollments,
      submissions: listSubmissions(id),
      examAttempts: listExamAttempts(id),
      studentSummaries: enrollments.map((e) => ({
        enrollment: e,
        progress: computeStudentProgress(course, e.studentId),
      })),
    };
  });
}

function wholeNumber(value: unknown, min: number, max: number, message: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new AppError(message);
  return n;
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || '');
    const studentId = String(data.studentId || '');

    const enrolledStudent = () => {
      const enrollment = getEnrollment(id, studentId);
      if (!enrollment) throw new AppError('Không tìm thấy học viên trong lớp.', 404);
      return enrollment;
    };
    const chosenSubsection = () => {
      const subsection = findSubsection(course, String(data.subsectionId || ''));
      if (!subsection) throw new AppError('Không tìm thấy mục này trong khoá học.', 404);
      return subsection;
    };
    const timedExam = () => {
      const subsection = chosenSubsection();
      if (!subsection.timedExamMinutes) throw new AppError('Mục này không phải bài thi tính giờ.');
      return subsection;
    };
    const attemptFor = (subsectionId: string) =>
      listExamAttempts(id, studentId).find((a) => a.subsectionId === subsectionId);

    if (action === 'rescore_problem') {
      const locationId = String(data.locationId || '').trim();
      const problem = findComponent(course, (c) => c.problem?.locationId === locationId)?.component.problem;
      if (!problem) throw new AppError('Không tìm thấy câu hỏi cần chấm lại.', 404);
      if (!isAutoGraded(problem)) throw new AppError('Câu hỏi này do giảng viên chấm nên không thể chấm lại tự động.');
      const improveOnly = data.mode === 'improve_only';
      const submissions = listSubmissions(id).filter((s) => s.locationId === locationId);
      let updatedCount = 0;
      for (const s of submissions) {
        const { score, maxScore } = gradeProblem(problem, s.answer);
        if ((score === s.score && maxScore === s.maxScore) || (improveOnly && score <= s.score)) continue;
        saveSubmission({ ...s, score, maxScore });
        updatedCount++;
      }
      return { ok: true, updatedCount, matchedCount: submissions.length };
    }

    if (action === 'exam_allowance') {
      const subsection = timedExam();
      enrolledStudent();
      const minutes = wholeNumber(data.minutes, 1, 240, 'Số phút bù phải là số nguyên từ 1 đến 240.');
      const existing = attemptFor(subsection.id);
      if (existing?.status === 'submitted')
        throw new AppError('Học viên đã nộp bài. Hãy đặt lại lượt thi nếu muốn cho làm lại.', 409);
      const next: TimedExamAttempt =
        !existing || existing.status === 'reset'
          ? // The clock starts when the student opens the exam, not when extra time is granted.
            {
              courseId: id,
              studentId,
              subsectionId: subsection.id,
              startedAt: existing?.startedAt || new Date().toISOString(),
              finishedAt: null,
              allowanceMinutes: (existing?.allowanceMinutes || 0) + minutes,
              lockedSession: false,
              status: 'reset',
            }
          : {
              ...existing,
              allowanceMinutes: (existing.allowanceMinutes || 0) + minutes,
              finishedAt: null,
              status: 'in_progress',
            };
      const deadline = examDeadline(subsection, next);
      if (deadline !== null && deadline <= Date.now())
        throw new AppError('Lượt thi đã hết giờ từ lâu nên bù giờ không còn tác dụng. Hãy đặt lại lượt thi.', 409);
      return { ok: true, attempt: saveExamAttempt(next) };
    }

    if (action === 'exam_reset') {
      const subsection = timedExam();
      enrolledStudent();
      // Old answers would keep their score and use up the attempts of the new sitting.
      for (const component of subsection.units.flatMap((u) => u.components)) deleteSubmission(id, studentId, component.id);
      return {
        ok: true,
        attempt: saveExamAttempt({
          courseId: id,
          studentId,
          subsectionId: subsection.id,
          startedAt: new Date().toISOString(),
          finishedAt: null,
          allowanceMinutes: 0,
          lockedSession: false,
          status: 'reset',
        }),
      };
    }

    if (action === 'extend_due_date') {
      const subsection = chosenSubsection();
      const enrollment = enrolledStudent();
      const newDueDate = String(data.newDueDate || '');
      if (!Number.isFinite(Date.parse(newDueDate))) throw new AppError('Hạn nộp mới chưa hợp lệ.');
      const reason = String(data.reason || 'Giảng viên gia hạn').slice(0, 300);
      return {
        ok: true,
        enrollment: saveEnrollment({
          ...enrollment,
          dueExtensions: { ...enrollment.dueExtensions, [subsection.id]: { newDueDate, reason } },
        }),
      };
    }

    if (action === 'staff_grade') {
      const componentId = String(data.componentId || '');
      const submission = listSubmissions(id, studentId).find((s) => s.componentId === componentId);
      const component = findComponent(course, (c) => c.id === componentId)?.component;
      if (!submission || !component) throw new AppError('Không tìm thấy bài nộp này.', 404);
      const staffComment = String(data.staffComment || '').trim().slice(0, 5000);

      if (component.ora) {
        const given = (data.staffScores || {}) as Record<string, unknown>;
        const staffScores: Record<string, number> = {};
        for (const criterion of component.ora.rubric) {
          const points = Number(given[criterion.id]);
          const highest = Math.max(0, ...criterion.options.map((o) => o.points));
          if (given[criterion.id] === undefined || !Number.isFinite(points) || points < 0 || points > highest)
            throw new AppError(`Hãy chấm tiêu chí «${criterion.name}» từ 0 đến ${highest} điểm.`);
          staffScores[criterion.id] = points;
        }
        return {
          ok: true,
          submission: saveSubmission({
            ...submission,
            score: Object.values(staffScores).reduce((a, b) => a + b, 0),
            maxScore: oraMaxScore(component.ora),
            needsGrading: false,
            staffComment,
            oraState: {
              step: 'done',
              responseText: submission.oraState?.responseText || String(submission.answer || ''),
              peerReviewsDone: submission.oraState?.peerReviewsDone || 0,
              staffScores,
              staffComment,
            },
          }),
        };
      }

      const maxScore = component.coderunner?.weight ?? component.problem?.weight ?? submission.maxScore;
      const score = Number(data.score);
      if (data.score === '' || data.score == null || !Number.isFinite(score) || score < 0 || score > maxScore)
        throw new AppError(`Hãy nhập điểm từ 0 đến ${maxScore}.`);
      return { ok: true, submission: saveSubmission({ ...submission, score, maxScore, needsGrading: false, staffComment }) };
    }

    if (action === 'issue_certificates') {
      if (!course.advancedSettings.certificateActive) throw new AppError('Khoá học này đang tắt cấp chứng chỉ.');
      const result = { issuedCount: 0, alreadyIssued: 0, notPassed: 0, auditCount: 0 };
      for (const enrollment of listCourseEnrollments(id)) {
        if (enrollment.track === 'audit') result.auditCount++;
        else if (enrollment.certificateIssuedAt) result.alreadyIssued++;
        else if (!computeStudentProgress(course, enrollment.studentId).passed) result.notPassed++;
        else {
          saveEnrollment({ ...enrollment, certificateIssuedAt: new Date().toISOString() });
          result.issuedCount++;
        }
      }
      return { ok: true, ...result };
    }

    if (action === 'ehust_json') {
      const all = !data.subsectionId || data.subsectionId === 'all';
      const chosen = all ? course.sections.flatMap((s) => s.subsections) : [chosenSubsection()];
      const questions = chosen.flatMap((sub) =>
        sub.units.flatMap((u) =>
          u.components.flatMap((c) => {
            const p = c.type === 'problem' ? c.problem : undefined;
            if (!p) return [];
            return [
              {
                id: p.locationId,
                subsectionId: sub.id,
                subsectionTitle: sub.title,
                type: p.kind,
                weight: p.weight,
                question: p.promptHtml,
                choices: p.choices || [],
                ...(p.kind === 'multiple_choice' ? { correctIndex: p.correctIndex } : {}),
                ...(p.kind === 'checkbox_halves' ? { correctIndices: p.correctIndices } : {}),
                ...(p.kind === 'numerical' ? { correctNumber: p.expectedNumber, tolerancePercent: p.tolerancePercent } : {}),
                ...(p.kind === 'text_input' ? { correctText: p.expectedText } : {}),
                ...(p.kind === 'dropdown' ? { dropdowns: p.dropdownOptions } : {}),
              },
            ];
          }),
        ),
      );
      if (!questions.length) throw new AppError('Phạm vi đã chọn chưa có câu hỏi nào để xuất.', 409);
      return {
        ok: true,
        ehustPayload: {
          courseId: course.id,
          courseNumber: course.number,
          subsectionId: all ? 'all' : chosen[0].id,
          title: all ? `${course.title} (Toàn bộ học phần)` : chosen[0].title,
          exportedAt: new Date().toISOString(),
          questions,
        },
      };
    }

    throw new AppError('Thao tác giảng viên không hợp lệ.');
  });
}