import { requireLearner } from '@/lib/auth';
import { field, body, route, type Context } from '@/lib/http';
import { AppError, getLesson, getSession } from '@/lib/store';
import { grantHelpAudio } from '@/lib/help-audio';
import { lessonHelpDetailed } from '@/lib/fein';

export async function POST(req: Request, { params }: Context) {
  return route(async () => {
    const session = getSession((await params).id, await requireLearner());
    const data = await body(req),
      lesson = getLesson(session.lessonId);
    if (typeof data.at !== 'number' || !Number.isFinite(data.at) || data.at < 0)
      throw new AppError('Mốc thời gian không hợp lệ.');
    const next = lesson.checkpoints.find((c) => !session.completed.includes(c.id));
    const cp = typeof data.checkpointId === 'string'
      ? lesson.checkpoints.find((c) => c.id === data.checkpointId && session.completed.includes(c.id))
      : undefined;
    const at = cp ? cp.at : Math.min(data.at, next?.at ?? lesson.duration, lesson.duration);
    const history = Array.isArray(data.history)
      ? data.history
          .slice(-8)
          .filter((x: unknown) => typeof x === 'string')
          .map((x: string) => x.slice(0, 900))
      : [];
    const { reply, evidence, engine, sketch, prerequisite } = await lessonHelpDetailed(
      lesson,
      at,
      field(data.question, 1000, 'câu hỏi'),
      history,
    );
    return {
      reply,
      evidence,
      engine,
      sketch,
      prerequisite,
      audioTicket: grantHelpAudio(session.id, reply),
    };
  });
}
