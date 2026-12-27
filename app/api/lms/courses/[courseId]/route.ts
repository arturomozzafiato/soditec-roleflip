import { isAdmin, isTeacher, requireLmsStudentIdentity, requireTeacher } from '@/lib/auth';
import { databaseCloudSyncEnabled, flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { AppError } from '@/lib/store';
import { body, route } from '@/lib/http';
import { learnerCourse, learnerPost, mergeCourseEdit } from '@/lib/lms-course';
import {
  canOpenCourse,
  computeStudentProgress,
  deleteLMSCourse,
  getEnrollment,
  getLMSCourse,
  listDiscussions,
  listExamAttempts,
  saveLMSCourse,
} from '@/lib/lms-store';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(req: Request, { params }: Ctx) {
  return route(async () => {
    const ownId = await requireLmsStudentIdentity();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const teacher = await isTeacher();
    if (!teacher && !canOpenCourse(course, ownId)) throw new AppError('Không tìm thấy khoá học.', 404);
    const studentId = (teacher && new URL(req.url).searchParams.get('studentId')) || ownId;
    const examAttempts = listExamAttempts(id, studentId);
    const discussions = listDiscussions(id);
    return {
      course: teacher ? course : learnerCourse(course, examAttempts),
      enrollment: getEnrollment(id, studentId),
      progress: computeStudentProgress(course, studentId),
      examAttempts,
      discussions: teacher ? discussions : discussions.map(learnerPost),
      isTeacher: teacher,
    };
  });
}

export async function PUT(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    const patch = await body(req);
    const course = saveLMSCourse(mergeCourseEdit(getLMSCourse(decodeURIComponent(courseId)), patch));
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());
    return { course };
  });
}

export function DELETE(_req: Request, { params }: Ctx) {
  return route(async () => {
    if (!(await isAdmin())) throw new AppError('Chỉ quản trị viên mới có quyền xoá học phần.', 403);
    const { courseId } = await params;
    deleteLMSCourse(decodeURIComponent(courseId));
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());
    return { ok: true };
  });
}