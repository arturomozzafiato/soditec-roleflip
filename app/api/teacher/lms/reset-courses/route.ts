import { requireTeacher } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { route } from '@/lib/http';
import { listLMSCourses, purgeAllCoursesAndLessons } from '@/lib/lms-store';
import { listLessons } from '@/lib/store';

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
    await requireTeacher();
    purgeAllCoursesAndLessons();
    await flushDatabaseCloudSyncNow();
    return {
      ok: true,
      coursesRemaining: listLMSCourses().length,
      lessonsRemaining: listLessons().length,
    };
  });
}
