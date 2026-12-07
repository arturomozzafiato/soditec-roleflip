import { requireAdmin } from '@/lib/auth';
import { r2GetObjectBuffer } from '@/lib/cloud-storage';
import { body, route } from '@/lib/http';
import { AppError } from '@/lib/store';
import { customVoiceUrl } from '@/lib/vbee';
import { normalizeBilingualCustomSpeech } from '@/lib/vbee-pronunciation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireAdmin();
    let status: Record<string, unknown> | null = null;
    const rawBuf =
      (await r2GetObjectBuffer('voice-model-v3/training_status.json')) ||
      (await r2GetObjectBuffer('voice-model-v2/training_status.json')) ||
      (await r2GetObjectBuffer('voice-model-v1-preview/training_status.json'));
    if (rawBuf) {
      try {
        status = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        status = null;
      }
    }
    return {
      customTtsConfigured: Boolean(customVoiceUrl()),
      customTtsUrl: customVoiceUrl(),
      trainingStatus: status,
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
    const base = customVoiceUrl();
    if (!base) {
      throw new AppError('Máy chủ giọng AI cá nhân (CUSTOM_TTS_URL) chưa sẵn sàng.', 503);
    }
    const spokenText = normalizeBilingualCustomSpeech(text);
    const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
    const res = await fetch(`${base}/v1/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        text: spokenText,
        speed: Number(data.speed) || 1.0,
        nfe_step: 32,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return Response.json(
        { error: `Máy chủ GPU đang nạp trọng số hoặc bận (${res.status}): ${errTxt.slice(0, 160)}` },
        { status: 502 },
      );
    }
    const mp3 = await res.arrayBuffer();
    return new Response(mp3, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, no-store',
        'X-Spoken-Preview': encodeURIComponent(spokenText),
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof AppError ? err.message : 'Không thể tổng hợp giọng thử nghiệm.' },
      { status: err instanceof AppError ? err.status : 500 },
    );
  }
}
