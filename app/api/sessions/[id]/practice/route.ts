import { guardAiCall } from '@/lib/ai-guard';
import { AiQuotaUsedUp } from '@/lib/ai-quota';
import { requireLearner } from '@/lib/auth';
import { body, field, route, type Context } from '@/lib/http';
import { AppError, getLesson, getSession } from '@/lib/store';
import { grantHelpAudio } from '@/lib/help-audio';
import { evaluateTurn, turnAiNeed } from '@/lib/fein';
import { prewarmSpokenTextClauses } from '@/lib/fein-gpu-tts';
export function POST(req: Request, { params }: Context) {
  return route(async () => {
    const session = getSession((await params).id, await requireLearner());
    const data = await body(req);
    const lesson = getLesson(session.lessonId);
    const checkpoint = lesson.checkpoints.find(cp => cp.id === data.checkpointId);
    if (!checkpoint || !session.completed.includes(checkpoint.id)) throw new AppError('Mốc này chưa hoàn thành.', 409);
    const answers = Array.isArray(data.history) ? data.history.slice(-4) : [];
    const prior = answers.map((item: unknown) => ({
      checkpointId: checkpoint.id,
      answer: field(item, 3500, 'lượt ôn tập'),
      evaluation: {status:'developing', feedback:'', evidence:'', engine:'local'} as const,
    }));
    const answer = field(data.answer, 3500, 'câu trả lời');
    const need = turnAiNeed(checkpoint);
    let useAi = need !== 'none';
    if (useAi) {
      try {
        await guardAiCall(req, 'chat');
      } catch (error) {
        if (need === 'required' && !(error instanceof AiQuotaUsedUp)) throw error;
        useAi = false;
      }
    }
    const evaluation = await evaluateTurn(lesson, checkpoint, answer, prior, { useAi });
    // Practice answers are not stored, so nobody will review this one.
    if (evaluation.unmarked)
      evaluation.feedback = 'Lúc này Fein chưa chấm được câu trả lời của bạn. Bạn có thể học tiếp và ôn lại đoạn này sau.';
    prewarmSpokenTextClauses(evaluation.feedback);
    return { evaluation: {...evaluation, audioTicket: grantHelpAudio(session.id, evaluation.feedback)} };
  });
}
