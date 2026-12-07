import { requireLearner } from '@/lib/auth';
import { body, field, route, type Context } from '@/lib/http';
import { getSession, getLesson, isReplay, recordTurn, requireNext } from '@/lib/store';
import { evaluateTurn } from '@/lib/fein';
export function POST(req: Request, { params }: Context) {
  return route(async () => {
    const owner = await requireLearner(),
      id = (await params).id,
      b = await body(req);
    const session = getSession(id, owner),
      lesson = getLesson(session.lessonId);
    const key = field(b.requestId, 100, 'mã lượt trả lời'),
      checkpointId = field(b.checkpointId, 90, 'điểm dừng'),
      answer = field(b.answer, 3500, 'câu trả lời (tối đa 3.500 ký tự)');
    if (isReplay(id, key, checkpointId, answer)) return { session };
    const cp = requireNext(session, lesson, checkpointId);
    const evaluation = await evaluateTurn(
      lesson,
      cp,
      answer,
      session.turns.filter((t) => t.checkpointId === checkpointId),
    );
    return {
      session: recordTurn(owner, id, key, { checkpointId, answer, evaluation }, session.turns.length),
    };
  });
}
