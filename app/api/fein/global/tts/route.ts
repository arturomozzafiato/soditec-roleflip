import { guardAiCall } from '@/lib/ai-guard';
import { isFeinGreeting } from '@/lib/fein-greeting';
import { consumePrewarmedClauseAudio, verifyGlobalFeinTicket } from '@/lib/fein-global-ticket';
import { body, field } from '@/lib/http';
import { AppError } from '@/lib/store';
import { feinGpuAudioResponse, feinGpuSpeech } from '@/lib/fein-gpu-tts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const b = await body(req);
    const fullText = field(b.text, 2000, 'lời nói của Fein');
    if (!isFeinGreeting(fullText) && !verifyGlobalFeinTicket(fullText, b.ttsTicket)) {
      throw new AppError('Thẻ xác thực giọng nói Fein không hợp lệ hoặc đã hết hạn.', 403);
    }
    const rawClause = typeof b.clause === 'string' ? b.clause.trim() : '';
    const spokenTarget =
      rawClause && rawClause.length >= 2 && rawClause.length <= fullText.length && fullText.includes(rawClause)
        ? rawClause
        : fullText;

    const t0 = Date.now();
    const prewarmed = b.fast === false ? null : await consumePrewarmedClauseAudio(spokenTarget);
    if (prewarmed && prewarmed.byteLength > 256) {
      return feinGpuAudioResponse(prewarmed, { tts_prewarm: Date.now() - t0 });
    }
    await guardAiCall(req, 'tts');
    const audio = await feinGpuSpeech(spokenTarget, {
      nfeStep: 16,
      format: b.fast === false ? 'mp3' : 'wav',
    });
    return feinGpuAudioResponse(audio, { tts_total: Date.now() - t0 });
  } catch (err) {
    return Response.json(
      { error: err instanceof AppError ? err.message : 'Chưa thể phát giọng nói của Fein.' },
      { status: err instanceof AppError ? err.status : 503 },
    );
  }
}
