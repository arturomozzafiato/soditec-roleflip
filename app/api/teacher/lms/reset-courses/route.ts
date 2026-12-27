import { requireAdmin, requireTeacher } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { body, route } from '@/lib/http';
import { listLMSCourses, purgeAllCoursesAndLessons } from '@/lib/lms-store';
import { AppError, countLessons, db } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireTeacher();
    return {
      coursesRemaining: listLMSCourses().length,
      lessonsRemaining: countLessons(),
    };
  });
}

/** Deletes every course and lesson. Accounts are only deleted when the request also says so. */
export function POST(req: Request) {
  return route(async () => {
    await requireAdmin();
    const data = await body(req);
    if (data.confirm !== 'XOA-TOAN-BO-KHOA-HOC')
      throw new AppError('Thao tác này xoá mọi khóa học và bài giảng. Cần gửi kèm mã xác nhận.', 400);
    purgeAllCoursesAndLessons();
    const d = db();
    if (data.deleteAccounts === true) {
      d.prepare("DELETE FROM users WHERE role != 'admin'").run();
      d.prepare('DELETE FROM notifications').run();
    }
    await flushDatabaseCloudSyncNow(true);
    const usersRow = d.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number } | undefined;
    return {
      ok: true,
      coursesRemaining: listLMSCourses().length,
      lessonsRemaining: countLessons(),
      usersRemaining: usersRow?.c ?? 0,
    };
  });
}
