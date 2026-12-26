import { guardAiCall } from '@/lib/ai-guard';
import { AppError } from '@/lib/store';
import { probeOrWakeCustomVoiceGpu } from '@/lib/vbee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Synchronized Sâu Fein GPU Wakeup Endpoint (`POST /api/tts/warmup`):
 * - `{ mode: "trigger" }` (default): Checks in <=750ms whether the GPU is already awake. If awake, returns
 *   `{ state: "awake", awake: true, coldBoot: false }` immediately. If sleeping, starts warming the L4 GPU
 *   in the background and immediately returns `{ state: "waking", awake: false, coldBoot: true }` so the UI
 *   plays the 10-15s «Sâu Fein đang thức dậy…» animation!
 * - `{ mode: "await" }`: Awaits actual GPU readiness (`/warmup` 200 OK) so Fein finishes waking up right when
 *   VRAM weights are hot.
 */
export async function POST(req: Request) {
  let mode: 'trigger' | 'await' = 'trigger';
  try {
    const ct = req.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const body = (await req.json().catch(() => ({}))) as { mode?: string };
      if (body.mode === 'await') mode = 'await';
    }
  } catch {
    // default trigger mode
  }

  try {
    await guardAiCall(req, 'wake');
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return Response.json(
      { ok: false, awake: false, state: 'sleeping', error: err.message },
      { status: err.status, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const result = await probeOrWakeCustomVoiceGpu(mode);
  return Response.json(
    { ok: true, ...result },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
