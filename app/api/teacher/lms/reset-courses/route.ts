import { requireAdmin, requireTeacher } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { route } from '@/lib/http';
import { listLMSCourses, purgeAllCoursesAndLessons } from '@/lib/lms-store';
import { db, listLessons } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireTeacher();
    return {
      coursesRemaining: listLMSCourses().length,
      lessonsRemaining: listLessons().length,
    };
  });
}

export function POST() {
  return route(async () => {
    await requireAdmin();
    purgeAllCoursesAndLessons();
    const d = db();
    try {
      d.prepare('DELETE FROM users WHERE LOWER(email) != LOWER(?)').run('minhtn.edu@gmail.com');
      d.prepare('DELETE FROM notifications').run();
    } catch {
      // ignore if tables absent
    }
    await flushDatabaseCloudSyncNow();
    const usersRow = d.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number } | undefined;
    return {
      ok: true,
      coursesRemaining: listLMSCourses().length,
      lessonsRemaining: listLessons().length,
      usersRemaining: usersRow?.c ?? 0,
    };
  });
}
