import { isAdmin, isTeacher, requireTeacher } from '@/lib/auth';
import { databaseCloudSyncEnabled, flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { AppError } from '@/lib/store';
import { body, route } from '@/lib/http';
import {
  computeStudentProgress,
  deleteLMSCourse,
  getEnrollment,
  getLMSCourse,
  listDiscussions,
  listExamAttempts,
  saveLMSCourse,
} from '@/lib/lms-store';
import type { LMSCourse } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const url = new URL(req.url);
    const teacher = await isTeacher();
    const viewAs = teacher && url.searchParams.get('viewAs') ? url.searchParams.get('viewAs')! : 'learner';
    const studentId = url.searchParams.get('studentId') || '202614819';
    const enrollment = getEnrollment(id, studentId);
    const progress = computeStudentProgress(course, studentId);
    const examAttempts = listExamAttempts(id, studentId);
    const discussions = listDiscussions(id);
    return {
      course,
      enrollment,
      progress,
      examAttempts,
      discussions,
      viewAs,
      isTeacher: teacher,
    };
  });
}

export async function PUT(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const payload = (await body(req)) as LMSCourse;
    getLMSCourse(id);
    const saved = saveLMSCourse({ ...payload, id });
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());
    return { course: saved };
  });
}

export function DELETE(_req: Request, { params }: Ctx) {
  return route(async () => {
    if (!(await isAdmin())) throw new AppError('Chỉ quản trị viên mới có quyền xoá học phần.', 403);
    const { courseId } = await params;
    deleteLMSCourse(courseId);
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());
    return { ok: true };
  });
}
