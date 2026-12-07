import { currentUser, learnerIdentity } from '@/lib/auth';
import { route } from '@/lib/http';
import { listLearnerFinishedSessions } from '@/lib/store';

export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    const [owner, user] = await Promise.all([learnerIdentity(), currentUser()]);
    const reports = listLearnerFinishedSessions(owner, user?.id, 50);
    return { reports };
  });
}
