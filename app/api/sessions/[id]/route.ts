import { currentUser, requireLearner } from '@/lib/auth';
import { route, type Context } from '@/lib/http';
import { getSession, getLesson, publicLesson } from '@/lib/store';

export function GET(_: Request, { params }: Context) {
  return route(async () => {
    const [owner, user] = await Promise.all([requireLearner(), currentUser()]);
    const session = getSession((await params).id, owner, user?.id);
    return { session, lesson: publicLesson(getLesson(session.lessonId)) };
  });
}
