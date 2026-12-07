import { consumePrewarmedClauseAudio, verifyGlobalFeinTicket } from '@/lib/fein-global-ticket';
import { normalizeFeinVoiceId } from '@/lib/fein-voice-profiles';
import { body, field } from '@/lib/http';
import { AppError } from '@/lib/store';
import { vbeeAudio, vbeeSpeaking } from '@/lib/vbee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const b = await body(req);
    const fullText = field(b.text, 2000, 'lời nói của Fein');
    const voiceId = normalizeFeinVoiceId(b.voice);
    const isDefaultGreeting =
      fullText === 'Chào bạn! Fein đang nghe đây — hãy nói trực tiếp điều bạn muốn tìm hiểu nhé.';
    if (!isDefaultGreeting && !verifyGlobalFeinTicket(fullText, b.ttsTicket)) {
      throw new AppError('Thẻ xác thực giọng nói Fein không hợp lệ hoặc đã hết hạn.', 403);
    }
    const rawClause = typeof b.clause === 'string' ? b.clause.trim() : '';
    const spokenTarget =
      rawClause && rawClause.length >= 2 && rawClause.length <= fullText.length && fullText.includes(rawClause)
        ? rawClause
        : fullText;

    // If Sentence 1 was already launched in-flight by `/api/fein/global`, await that exact in-flight buffer!
    const prewarmed = consumePrewarmedClauseAudio(spokenTarget, voiceId);
    if (prewarmed) {
      const buf = await prewarmed;
      if (buf && buf.byteLength > 256) {
        return new Response(new Uint8Array(buf), {
          headers: {
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'private, no-store',
            'X-TTS-Provider': 'custom-bilingual-prewarmed',
            'X-Fein-Voice-Id': voiceId,
          },
        });
      }
    }

    if (!vbeeSpeaking()) {
      throw new AppError('Dịch vụ giọng nói Fein chưa sẵn sàng.', 503);
    }
    // 22 Sway-Sampled BF16 ODE steps on NVIDIA L4 deliver smooth, natural full-sentence prosody in ~0.3s!
    return await vbeeAudio(spokenTarget, req.signal, voiceId, {
      stream: false,
      skipAiPronunciation: true,
      nfeStep: b.fast !== false ? 22 : 28,
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof AppError ? err.message : 'Chưa thể phát giọng nói của Fein.' },
      { status: err instanceof AppError ? err.status : 503 },
    );
  }
}
