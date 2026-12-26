import { currentAdminProfileId, requireAdmin } from '@/lib/auth';
import { r2GetObjectBuffer } from '@/lib/cloud-storage';
import { DEFAULT_VOICE_STUDIO_ID, getFeinVoiceProfile, normalizeFeinVoiceId } from '@/lib/fein-voice-profiles';
import { body, route } from '@/lib/http';
import { AppError } from '@/lib/store';
import { vbeeAudio, customVoiceUrl } from '@/lib/vbee';
import { normalizeBilingualCustomSpeech } from '@/lib/vbee-pronunciation';
import { listAllVoiceProfilesSummary } from '@/lib/voice-studio-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return route(async () => {
    await requireAdmin();
    const url = new URL(req.url);
    const sessionProfile = (await currentAdminProfileId()) || DEFAULT_VOICE_STUDIO_ID;
    const voiceId = url.searchParams.get('voiceId')
      ? normalizeFeinVoiceId(url.searchParams.get('voiceId'), DEFAULT_VOICE_STUDIO_ID)
      : sessionProfile;
    const profile = getFeinVoiceProfile(voiceId);

    let status: Record<string, unknown> | null = null;
    const rawBuf =
      voiceId === 'minh'
        ? (await r2GetObjectBuffer('voice-model-v3/training_status.json')) ||
          (await r2GetObjectBuffer('voice-model-v2/training_status.json')) ||
          (await r2GetObjectBuffer('voice-model-v1-preview/training_status.json'))
        : await r2GetObjectBuffer(`${profile.r2ModelPrefix}/training_status.json`);

    if (rawBuf) {
      try {
        status = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        status = null;
      }
    }
    return {
      voiceId,
      speakerName: profile.fullName,
      customTtsConfigured: Boolean(customVoiceUrl()),
      customTtsUrl: customVoiceUrl(),
      trainingStatus: status,
      profilesSummary: listAllVoiceProfilesSummary(),
    };
  });
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const data = await body(req);
    const text = String(data.text || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 800) {
      return Response.json({ error: 'Vui lòng nhập câu thử nghiệm từ 2 đến 800 ký tự.' }, { status: 400 });
    }
    const sessionProfile = (await currentAdminProfileId()) || DEFAULT_VOICE_STUDIO_ID;
    const voiceId = data.voiceId ? normalizeFeinVoiceId(data.voiceId, DEFAULT_VOICE_STUDIO_ID) : sessionProfile;
    const spokenText = normalizeBilingualCustomSpeech(text);

    const res = await vbeeAudio(text, req.signal, voiceId, {
      skipAiPronunciation: true,
      nfeStep: 16,
    });
    if (!res.ok) {
      throw new AppError('Chưa thể tổng hợp giọng thử nghiệm lúc này.', 502);
    }
    const mp3 = await res.arrayBuffer();
    return new Response(mp3, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, no-store',
        'X-Spoken-Preview': encodeURIComponent(spokenText),
        'X-TTS-Provider': res.headers.get('X-TTS-Provider') || 'custom-bilingual',
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof AppError ? err.message : 'Không thể tổng hợp giọng thử nghiệm.' },
      { status: err instanceof AppError ? err.status : 500 },
    );
  }
}
