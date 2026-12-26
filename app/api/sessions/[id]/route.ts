import { currentUser, learnerIdentity, requireLearner } from '@/lib/auth';
import { body, route, type Context } from '@/lib/http';
import { AppError, getLesson, getSession, publicLesson, updateSessionPosition } from '@/lib/store';

export function GET(_: Request, { params }: Context) {
  return route(async () => {
    const [owner, user] = await Promise.all([requireLearner(), currentUser()]);
    const session = getSession((await params).id, owner, user?.id);
    return { session, lesson: publicLesson(getLesson(session.lessonId)) };
  });
}

export function PATCH(req: Request, { params }: Context) {
  return route(async () => {
    const [owner, user, payload] = await Promise.all([learnerIdentity(), currentUser(), body(req)]);
    if (!owner && !user?.id) throw new AppError('Chưa xác thực người học.', 401);
    const rawSec = Number((payload as { second?: unknown }).second);
    if (!Number.isFinite(rawSec) || rawSec < 0) {
      throw new AppError('Vị trí thời gian không hợp lệ.', 400);
    }
    const updated = updateSessionPosition((await params).id, rawSec, owner ?? undefined, user?.id);
    return { ok: true, lastPositionSec: updated.lastPositionSec };
  });
}
