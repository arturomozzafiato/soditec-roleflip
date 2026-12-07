import { requireTeacher } from '@/lib/auth';
import { route } from '@/lib/http';
import { listAllRecentFinishedReports } from '@/lib/store';

export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireTeacher();
    return { reports: listAllRecentFinishedReports(40) };
  });
}
