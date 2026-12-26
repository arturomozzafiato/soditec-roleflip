import { isAdmin, isTeacher, requireLmsStudentIdentity, requireTeacher } from '@/lib/auth';
import { databaseCloudSyncEnabled, flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { AppError } from '@/lib/store';
import { body, route } from '@/lib/http';
import {
  computeStudentProgress,
  deleteLMSCourse,
  getEnrollment,
  getLMSCourse,
  isCoursePublic,
  listDiscussions,
  listExamAttempts,
  saveLMSCourse,
} from '@/lib/lms-store';
import type { LMSCourse } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return route(async () => {
    const ownId = await requireLmsStudentIdentity();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const url = new URL(req.url);
    const teacher = await isTeacher();
    if (!teacher && !isCoursePublic(course)) throw new AppError('Không tìm thấy khoá học.', 404);
    const viewAs = teacher && url.searchParams.get('viewAs') ? url.searchParams.get('viewAs')! : 'learner';
    const studentId = (teacher && url.searchParams.get('studentId')) || ownId;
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
