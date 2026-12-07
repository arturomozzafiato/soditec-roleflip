import { requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import {
  computeStudentProgress,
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

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const enrollments = listCourseEnrollments(id);
    const submissions = listSubmissions(id);
    const examAttempts = listExamAttempts(id);
    const studentSummaries = enrollments.map((e) => ({
      enrollment: e,
      progress: computeStudentProgress(course, e.studentId),
    }));
    return { course, enrollments, submissions, examAttempts, studentSummaries };
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || '');

    if (action === 'rescore_problem') {
      const locationId = String(data.locationId || '').trim();
      const mode = data.mode === 'improve_only' ? 'improve_only' : 'all';
      if (!locationId) throw new AppError('Nhập Location ID của câu hỏi cần chấm lại.');
      const subs = listSubmissions(id).filter((s) => s.locationId === locationId);
      let updated = 0;
      for (const s of subs) {
        const nextScore = s.maxScore;
        if (mode === 'improve_only' && nextScore <= s.score) continue;
        saveSubmission({ ...s, score: nextScore, submittedAt: new Date().toISOString() });
        updated++;
      }
      return { ok: true, updatedCount: updated, matchedCount: subs.length };
    }

    if (action === 'exam_allowance') {
      const studentId = String(data.studentId || '');
      const subsectionId = String(data.subsectionId || '');
      const minutes = Number(data.minutes || 15);
      const existing = listExamAttempts(id, studentId).find((a) => a.subsectionId === subsectionId);
      const saved = saveExamAttempt({
        courseId: id,
        studentId,
        subsectionId,
        startedAt: existing?.startedAt || new Date().toISOString(),
        finishedAt: existing?.finishedAt || null,
        allowanceMinutes: (existing?.allowanceMinutes || 0) + minutes,
        lockedSession: existing?.lockedSession || false,
        status: existing?.status || 'in_progress',
      });
      return { ok: true, attempt: saved };
    }

    if (action === 'exam_reset') {
      const studentId = String(data.studentId || '');
      const subsectionId = String(data.subsectionId || '');
      const saved = saveExamAttempt({
        courseId: id,
        studentId,
        subsectionId,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        allowanceMinutes: 0,
        lockedSession: false,
        status: 'reset',
      });
      return { ok: true, attempt: saved };
    }

    if (action === 'exam_unlock') {
      const studentId = String(data.studentId || '');
      const subsectionId = String(data.subsectionId || '');
      const existing = listExamAttempts(id, studentId).find((a) => a.subsectionId === subsectionId);
      if (!existing) throw new AppError('Chưa có phiên thi của học viên này.', 404);
      const saved = saveExamAttempt({ ...existing, lockedSession: false });
      return { ok: true, attempt: saved };
    }

    if (action === 'extend_due_date') {
      const studentId = String(data.studentId || '');
      const subsectionId = String(data.subsectionId || '');
      const newDueDate = String(data.newDueDate || '');
      const reason = String(data.reason || 'Giảng viên gia hạn');
      const e = getEnrollment(id, studentId);
      if (!e) throw new AppError('Không tìm thấy học viên trong lớp.', 404);
      const updated = saveEnrollment({
        ...e,
        dueExtensions: { ...e.dueExtensions, [subsectionId]: { newDueDate, reason } },
      });
      return { ok: true, enrollment: updated };
    }

    if (action === 'ora_staff_grade') {
      const studentId = String(data.studentId || '');
      const componentId = String(data.componentId || '');
      const staffScores = (data.staffScores || {}) as Record<string, number>;
      const staffComment = String(data.staffComment || '');
      const existing = listSubmissions(id, studentId).find((s) => s.componentId === componentId);
      if (!existing) throw new AppError('Học viên chưa nộp bài ORA này.', 404);
      const total = Object.values(staffScores).reduce((a, b) => a + Number(b || 0), 0);
      const saved = saveSubmission({
        ...existing,
        score: total,
        oraState: {
          ...(existing.oraState || { step: 'done', responseText: String(existing.answer || ''), peerReviewsDone: 0 }),
          step: 'done',
          staffScores,
          staffComment,
        },
      });
      return { ok: true, submission: saved };
    }

    if (action === 'issue_certificates') {
      const targetIds = Array.isArray(data.studentIds)
        ? (data.studentIds as string[])
        : listCourseEnrollments(id).map((e) => e.studentId);
      let issued = 0;
      for (const sid of targetIds) {
        const e = getEnrollment(id, sid);
        if (!e || e.track === 'audit') continue;
        const prog = computeStudentProgress(course, sid);
        if (prog.passed || data.force === true) {
          saveEnrollment({ ...e, certificateIssuedAt: new Date().toISOString() });
          issued++;
        }
      }
      return { ok: true, issuedCount: issued };
    }

    if (action === 'ehust_json') {
      const subsectionId = String(data.subsectionId || '');
      const allSubs = course.sections.flatMap((s) => s.subsections);
      const targetSubs =
        subsectionId && subsectionId !== 'all'
          ? allSubs.filter((x) => x.id === subsectionId)
          : allSubs;
      const effectiveSubs = targetSubs.length > 0 ? targetSubs : allSubs;
      type EhustExportItem = {
        id: string;
        subsectionId: string;
        subsectionTitle: string;
        type: string;
        question: string;
        choices: string[];
        correctIndex: number;
      };
      const problems: EhustExportItem[] = effectiveSubs.flatMap((sub) =>
        sub.units.flatMap((u) =>
          u.components.flatMap((c): EhustExportItem[] => {
            if (c.type === 'problem' && c.problem) {
              return [
                {
                  id: c.problem.locationId,
                  subsectionId: sub.id,
                  subsectionTitle: sub.title,
                  type: c.problem.kind,
                  question: c.problem.promptHtml,
                  choices: c.problem.choices || [],
                  correctIndex: c.problem.correctIndex ?? 0,
                },
              ];
            }
            if (c.type === 'roleflip' && c.roleflipLessonId) {
              return [
                {
                  id: `roleflip:${c.roleflipLessonId}`,
                  subsectionId: sub.id,
                  subsectionTitle: sub.title,
                  type: 'roleflip_interactive',
                  question: c.title,
                  choices: [],
                  correctIndex: 0,
                },
              ];
            }
            return [];
          }),
        ),
      );
      return {
        ok: true,
        ehustPayload: {
          courseId: course.id,
          courseNumber: course.number,
          subsectionId: targetSubs.length === 1 ? targetSubs[0].id : 'all',
          title: targetSubs.length === 1 ? targetSubs[0].title : `${course.title} (Toàn bộ học phần)`,
          exportedAt: new Date().toISOString(),
          questions: problems,
        },
      };
    }

    throw new AppError('Thao tác giảng viên không hợp lệ.');
  });
}
