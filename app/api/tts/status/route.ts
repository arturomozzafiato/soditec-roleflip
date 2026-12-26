import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { summarizeLatencyTelemetry } from '@/lib/latency-telemetry';
import { checkCustomVoiceGpuStatusNonWaking } from '@/lib/vbee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Non-Waking GPU Sleep/Awake Check (`GET /api/tts/status`):
 * Called once when a web session loads so Sâu Fein displays `awake` (`idle`) if the GPU container is
 * already warm in Cloud Run, or peacefully `sleeping` if the GPU has scaled to zero — without triggering
 * an unnecessary cold-boot wakeup!
 */
export async function GET() {
  try {
    await restoreDatabaseFromR2IfNeeded();
  } catch {
    // ignore
  }
  const status = await checkCustomVoiceGpuStatusNonWaking();
  return Response.json(
    { ...status, telemetry: summarizeLatencyTelemetry() },
    {
      headers: { 'Cache-Control': 'private, no-store' },
    },
  );
}
