import { currentUser, learnerIdentity } from '@/lib/auth';
import { findLatestSessionForLesson, getLesson, getSession, publicLesson, AppError } from '@/lib/store';
import { route, type Context } from '@/lib/http';

export function GET(req: Request, { params }: Context) {
  return route(async () => {
    const l = getLesson((await params).id);
    if (!l.published) throw new AppError('Bài học chưa xuất bản.', 404);
    const url = new URL(req.url);
    const candidateSid = url.searchParams.get('sessionId');
    let restoredSession = null;
    try {
      const [owner, user] = await Promise.all([learnerIdentity(), currentUser()]);
      if (owner || user?.id) {
        if (candidateSid) {
          try {
            const s = getSession(candidateSid, owner ?? undefined, user?.id);
            if (s.lessonId === l.id) restoredSession = s;
          } catch {
            restoredSession = null;
          }
        }
        if (!restoredSession) {
          restoredSession = findLatestSessionForLesson(l.id, owner ?? undefined, user?.id);
        }
      }
    } catch {
      restoredSession = null;
    }
    return {
      lesson: publicLesson(l),
      ...(restoredSession ? { restoredSession } : {}),
    };
  });
}
