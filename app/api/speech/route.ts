import { guardAiCall } from '@/lib/ai-guard';
import { currentUser, learnerIdentity } from '@/lib/auth';
import { AppError, hasActiveSession } from '@/lib/store';
import {
  geminiLectureConfigured,
  geminiSpeechTranscript,
  SpeechProviderError,
} from '@/lib/google-transcript';
import { boundedForm, IngestError, ingestErrorResponse, transcribe, voiceLimit } from '@/lib/ingest';
import { localSpeechAvailable, localTranscription } from '@/lib/local-speech';

export const runtime = 'nodejs';
const formats: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'mp4',
  'video/mp4': 'mp4',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/flac': 'flac',
};
const windowMs = 60_000;
const calls = new Map<string, number[]>();

function reserveTurn(owner: string) {
  const now = Date.now();
  for (const [key, times] of calls) if (times[times.length - 1] <= now - windowMs) calls.delete(key);
  const recent = (calls.get(owner) || []).filter((at) => at > now - windowMs);
  if (recent.length >= 12)
    throw new IngestError('Bạn vừa gửi nhiều lượt nói. Hãy chờ một phút hoặc chuyển sang Chat.', 429);
  calls.set(owner, [...recent, now]);
}

export async function POST(request: Request) {
  try {
    const [owner, user] = await Promise.all([learnerIdentity(), currentUser()]);
    const forwardedIp = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'guest';
    const rateKey =
      owner && hasActiveSession(owner)
        ? owner
        : user?.id
          ? `user:${user.id}`
          : owner
            ? `anon:${owner}`
            : `ip:${forwardedIp}`;
    const hasGroq = Boolean(process.env.GROQ_API_KEY);
    const hasLocal = !hasGroq && (await localSpeechAvailable());
    const hasGemini = !hasGroq && !hasLocal && geminiLectureConfigured();
    if (!hasGroq && !hasLocal && !hasGemini)
      throw new IngestError('Máy chủ chưa cấu hình nhận giọng nói. Bạn có thể dùng Chat.', 503);
    const form = await boundedForm(request, voiceLimit + 16_384);
    const audio = form.get('audio');
    if (!(audio instanceof File) || !audio.size) throw new IngestError('Chưa nhận được bản ghi âm.');
    if (audio.size > voiceLimit)
      throw new IngestError('Bản ghi quá dài. Hãy chia thành lượt nói ngắn.', 413);
    const mimeType = audio.type.split(';')[0].toLowerCase();
    const extension = formats[mimeType];
    if (!extension)
      throw new IngestError('Định dạng ghi âm chưa được hỗ trợ. Bạn có thể dùng Chat.', 415);
    reserveTurn(rateKey);
    try {
      await guardAiCall(request, 'speech');
    } catch (err) {
      if (err instanceof AppError) throw new IngestError(err.message, err.status);
      throw err;
    }
    const terms = String(form.get('terms') || '');
    let text = '';
    if (hasGroq) {
      ({ text = '' } = await transcribe(audio, 'turn.' + extension, false, terms));
    } else if (hasLocal) {
      ({ text } = await localTranscription({ audio, terms }));
    } else {
      try {
        text = await geminiSpeechTranscript(audio, mimeType, terms);
      } catch (err) {
        if (err instanceof SpeechProviderError) throw new IngestError(err.message, err.status);
        throw err;
      }
    }
    if (typeof text !== 'string' || !text.trim())
      throw new IngestError('Chưa nghe rõ lời nói. Hãy thử lại gần mic hơn.', 422);
    return Response.json({ text: text.trim() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return ingestErrorResponse(error);
  }
}
