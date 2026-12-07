import { customVoiceConfigured, vbeeListening, vbeeSpeaking } from '@/lib/vbee';
import { localSpeechAvailable } from '@/lib/local-speech';
import { geminiLectureConfigured } from '@/lib/google-transcript';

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
  const customTts = customVoiceConfigured();
  const tts = vbeeSpeaking();
  return Response.json({
    stt: Boolean(sttEngine),
    sttEngine,
    ttsEngine: customTts ? 'custom' : tts ? 'vbee' : null,
    tts,
    gemini,
    ollama: !!process.env.OLLAMA_MODEL,
  });
}
