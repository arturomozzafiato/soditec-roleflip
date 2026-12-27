import { clientAddress } from '@/lib/ai-guard';
import { currentUser, ensureLearner } from '@/lib/auth';
import { body, route, field } from '@/lib/http';
import { countAttempt } from '@/lib/rate-limit';
import { startSession } from '@/lib/store';

export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    const [owner, user] = await Promise.all([ensureLearner(), currentUser()]);
    const name = field(b.name, 80, 'tên hiển thị');
    // A whole class can share one address, so guests get room for a class and not for a flood.
    if (user) countAttempt(`session:user:${user.id}`, 60, 600_000);
    else countAttempt(`session:guest:${clientAddress(req)}`, 150, 600_000);
    const session = startSession(field(b.lessonId, 100, 'bài học'), name, owner, {
      userId: user?.id,
      userEmail: user?.email,
    });
    return { session };
  });
}
