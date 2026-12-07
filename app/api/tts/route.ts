import { acceptedFeinVoiceSelection, feinVoiceSample } from '@/lib/fein-voices';
import { validHelpAudio } from '@/lib/help-audio';
import { readQuestionAudio } from '@/lib/vbee-preview';
import { customVoiceConfigured, vbeeAudio, vbeeSpeaking } from '@/lib/vbee';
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
    const voice = acceptedFeinVoiceSelection(b.voice);
    if (
      !(
        text === feinVoiceSample ||
        validHelpAudio(s.id, text, b.helpTicket) ||
        allowedCheckpointPrompt ||
        allowedTurnFeedback ||
        allowedHelpIntro
      )
    )
      throw new AppError('Âm thanh chỉ dành cho lượt trao đổi hiện tại.', 403);
    if (vbeeSpeaking()) {
      const prepared =
        !customVoiceConfigured() && spokenTarget === text && allowedCheckpointPrompt && !voice
          ? await readQuestionAudio(text)
          : null;
      if (prepared) return new Response(new Uint8Array(prepared), { headers: { 'Content-Type':'audio/mpeg', 'Cache-Control':'private, no-store' } });
      return await vbeeAudio(spokenTarget, req.signal, voice, {
        stream: Boolean(b.stream),
        nfeStep: 32,
      });
    }
    throw new AppError('Dịch vụ giọng nói Fein chưa sẵn sàng.', 503);
  } catch (e) {
    return Response.json(
      { error: e instanceof AppError ? e.message : 'Chưa thể phát âm thanh.' },
      { status: e instanceof AppError ? e.status : 503 },
    );
  }
}
