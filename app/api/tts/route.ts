import { guardAiCall } from '@/lib/ai-guard';
import { feinVoiceSample } from '@/lib/fein-voices';
import {
  consumePrewarmedClauseAudio,
  setPrewarmedClauseAudio,
} from '@/lib/fein-global-ticket';
import { validHelpAudio } from '@/lib/help-audio';
import { feinGpuAudioResponse, feinGpuSpeech } from '@/lib/fein-gpu-tts';
import { requireLearner } from '@/lib/auth';
import { body, field } from '@/lib/http';
import { getSession, getLesson, AppError } from '@/lib/store';
export async function POST(req: Request) {
  try {
    const owner = await requireLearner();
    const b = await body(req);
    const s = getSession(field(b.sessionId, 100, 'lượt học'), owner),
      l = getLesson(s.lessonId);
    const text = field(b.text, 2000, 'lời của Fein');
    const rawClause = typeof b.clause === 'string' ? b.clause.trim() : '';
    const spokenTarget =
      rawClause && rawClause.length >= 2 && rawClause.length <= text.length && text.includes(rawClause)
        ? rawClause
        : text;
    const allowedCheckpointPrompt = l.checkpoints.some((c) => c.prompt === text);
    const allowedTurnFeedback = s.turns.some((t) => t.evaluation.feedback === text);
    const allowedHelpIntro = text.startsWith('Bạn đang tạm dừng ở ') && text.length <= 220;
    if (
      !(
        text === feinVoiceSample ||
        validHelpAudio(s.id, text, b.helpTicket) ||
        validHelpAudio(s.id, spokenTarget, b.helpTicket) ||
        allowedCheckpointPrompt ||
        allowedTurnFeedback ||
        allowedHelpIntro
      )
    )
      throw new AppError('Âm thanh chỉ dành cho lượt trao đổi hiện tại.', 403);
    const t0 = Date.now();
    const prewarmed = await consumePrewarmedClauseAudio(spokenTarget);
    if (prewarmed && prewarmed.byteLength > 256) {
      return feinGpuAudioResponse(prewarmed, { tts_prewarm: Date.now() - t0 });
    }
    await guardAiCall(req, 'tts');
    const audio = await feinGpuSpeech(spokenTarget, { nfeStep: 16, format: 'wav' });
    setPrewarmedClauseAudio(spokenTarget, Promise.resolve(audio));
    return feinGpuAudioResponse(audio, { tts_total: Date.now() - t0 });
  } catch (e) {
    return Response.json(
      { error: e instanceof AppError ? e.message : 'Chưa thể phát âm thanh.' },
      { status: e instanceof AppError ? e.status : 503 },
    );
  }
}
