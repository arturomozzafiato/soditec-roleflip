import { currentUser, ensureLearner } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { body, route, field } from '@/lib/http';
import { startSession } from '@/lib/store';

export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    const [owner, user] = await Promise.all([ensureLearner(), currentUser()]);
    const name = field(b.name, 80, 'tên hiển thị');
    const session = startSession(field(b.lessonId, 100, 'bài học'), name, owner, {
      userId: user?.id,
      userEmail: user?.email,
    });
    await flushDatabaseCloudSyncNow().catch(() => {});
    return { session };
  });
}
