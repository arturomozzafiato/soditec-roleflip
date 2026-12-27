import { currentUser, lmsStudentIdentity, requireLearner } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { generatePersonalTakeaway } from '@/lib/fein';
import { route, type Context } from '@/lib/http';
import { getEnrollment, listLMSCourses, saveEnrollment } from '@/lib/lms-store';
import {
  attachPersonalReport,
  computePersonalReportMetrics,
  finishSession,
  getLesson,
} from '@/lib/store';
import { createNotification } from '@/lib/users';

/** Two finish requests for one session (a double click, a retry) share one report. */
const finishing = new Map<string, Promise<unknown>>();

export function POST(_: Request, { params }: Context) {
  return route(async () => {
    const { id } = await params;
    for (let running = finishing.get(id); running; running = finishing.get(id)) await running.catch(() => {});
    const work = finish(id);
    finishing.set(id, work);
    try {
      return await work;
    } finally {
      finishing.delete(id);
    }
  });
}

async function finish(id: string) {
    const [owner, user, studentId] = await Promise.all([
      requireLearner(),
      currentUser(),
      lmsStudentIdentity(),
    ]);
    let session = finishSession(id, owner, user?.id);

    if (!session.personalReport) {
      const lesson = getLesson(session.lessonId);
      const metrics = computePersonalReportMetrics(lesson, session);
      const aiTakeaway = await generatePersonalTakeaway(lesson, session);
      const now = new Date().toISOString();
      const turns = session.turns;
      const waiting = lesson.checkpoints.filter(
        (cp) => turns.findLast((t) => t.checkpointId === cp.id)?.evaluation.unmarked,
      ).length;
      const score = (name: string) =>
        metrics.masteryScore !== null
          ? `${name}: ${metrics.masteryScore}%`
          : waiting
            ? 'Chưa có điểm, chờ giảng viên chấm'
            : 'Đã xem hết bài';
      session = attachPersonalReport(session.id, {
        ...metrics,
        aiTakeaway,
        sentToTeacherAt: now,
      });

      // Automatically mark matching LMS unit(s) completed for this learner
      try {
        for (const course of listLMSCourses()) {
          if (lesson.courseId && course.id !== lesson.courseId) continue;
          const matchingUnitIds: string[] = [];
          for (const sec of course.sections) {
            for (const sub of sec.subsections) {
              for (const u of sub.units) {
                if (u.components.some((c) => c.roleflipLessonId === lesson.id)) {
                  matchingUnitIds.push(u.id);
                }
              }
            }
          }
          if (matchingUnitIds.length) {
            const enrollment = getEnrollment(course.id, studentId);
            if (enrollment) {
              const merged = Array.from(
                new Set([...enrollment.completedUnitIds, ...matchingUnitIds]),
              );
              saveEnrollment({ ...enrollment, completedUnitIds: merged });
            }
          }
        }
      } catch {
        // Non-blocking LMS completion sync
      }

      // Automatically deliver personal report notification to Admin / Lecturer Dashboard
      createNotification({
        userId: 'teacher:broadcast',
        title: `Báo cáo cá nhân mới · ${session.name} hoàn thành «${lesson.title}»`,
        body: `${score('Mức độ hiểu bài')} · ${metrics.totalTurns} lượt trao đổi với Fein${
          metrics.roteFlagsCount
            ? ` · ${metrics.roteFlagsCount} lần nhắc tự diễn đạt lại`
            : waiting || !metrics.totalTurns
              ? ''
              : ' · Tự diễn đạt tốt'
        }${waiting ? ` · ${waiting} câu Fein chưa chấm được, cần bạn xem lại` : ''}.`,
        href: `/teacher/reports/${lesson.id}`,
        kind: 'student_report',
      });

      // Also notify the student account (if logged in) so they can revisit their report anytime
      const targetUserId = session.userId || user?.id;
      if (targetUserId) {
        createNotification({
          userId: targetUserId,
          title: `Báo cáo cá nhân bài «${lesson.title}» đã sẵn sàng`,
          body: `${score('Mức độ nắm bài')} · Giảng viên cũng đã nhận được báo cáo.`,
          href: `/learn/${lesson.id}?session=${session.id}`,
          kind: 'personal_report_ready',
        });
      }
    }

    await flushDatabaseCloudSyncNow().catch(() => {});
    return { session };
}
