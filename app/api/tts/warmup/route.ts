import { after } from 'next/server';
import { customVoiceConfigured, warmupCustomVoiceServer } from '@/lib/vbee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Predictive Pre-Warming Endpoint:
 * Triggered silently 10-12s before an upcoming student checkpoint (or when opening Fein Help)
 * so the Cloud Run Serverless GPU (`min-instances = 0`) wakes up and loads VRAM BEFORE the student submits!
 */
export async function POST() {
  if (!customVoiceConfigured()) {
    return Response.json({ ok: true, skipped: true });
  }
  try {
    after(async () => {
      await warmupCustomVoiceServer().catch(() => {});
    });
  } catch {
    void warmupCustomVoiceServer().catch(() => {});
  }
  return Response.json({ ok: true, warming: true });
}
