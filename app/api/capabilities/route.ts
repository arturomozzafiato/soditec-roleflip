import { customVoiceConfigured, vbeeListening } from '@/lib/vbee';
import { localSpeechAvailable } from '@/lib/local-speech';
import { geminiLectureConfigured } from '@/lib/google-transcript';
import { videoLimitMb } from '@/lib/ingest';

export const dynamic = 'force-dynamic';
export async function GET() {
  const gemini = geminiLectureConfigured();
  const sttEngine = vbeeListening()
    ? 'vbee'
    : process.env.GROQ_API_KEY
      ? 'groq'
      : (await localSpeechAvailable())
        ? 'local'
        : gemini
          ? 'gemini'
          : null;
  const tts = customVoiceConfigured() && process.env.ROLEFLIP_FORCE_LOCAL_TTS !== '1';
  return Response.json({
    stt: Boolean(sttEngine),
    sttEngine,
    ttsEngine: tts ? 'custom' : null,
    tts,
    gemini,
    ollama: !!process.env.OLLAMA_MODEL,
    videoLimitMb,
  });
}
