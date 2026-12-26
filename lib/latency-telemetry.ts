export interface LatencyEvent {
  route: string;
  ts: number;
  llmTtftMs?: number;
  llmTotalMs?: number;
  ttsQueueMs?: number;
  ttsInferMs?: number;
  totalMs?: number;
  format?: 'wav' | 'mp3';
  nfeStep?: number;
  cacheHit?: boolean;
}

const MAX_EVENTS = 100;

const globalState = globalThis as typeof globalThis & {
  __roleFlipLatencyRing?: LatencyEvent[];
};

function getRing(): LatencyEvent[] {
  return (globalState.__roleFlipLatencyRing ??= []);
}

export function recordLatencyEvent(event: Omit<LatencyEvent, 'ts'>): void {
  const ring = getRing();
  ring.push({ ...event, ts: Date.now() });
  if (ring.length > MAX_EVENTS) {
    ring.splice(0, ring.length - MAX_EVENTS);
  }
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function summarizeMetric(values: Array<number | undefined>) {
  const nums = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (!nums.length) return null;
  const avg = Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
  return { count: nums.length, avgMs: avg, p50Ms: percentile(nums, 50), p95Ms: percentile(nums, 95) };
}

export function summarizeLatencyTelemetry() {
  const ring = getRing();
  return {
    totalEvents: ring.length,
    llmTtft: summarizeMetric(ring.map((e) => e.llmTtftMs)),
    llmTotal: summarizeMetric(ring.map((e) => e.llmTotalMs)),
    ttsQueue: summarizeMetric(ring.map((e) => e.ttsQueueMs)),
    ttsInfer: summarizeMetric(ring.map((e) => e.ttsInferMs)),
    total: summarizeMetric(ring.map((e) => e.totalMs)),
    recent: ring.slice(-10),
  };
}

export function formatServerTimingHeader(parts: Record<string, number | undefined>): string {
  return Object.entries(parts)
    .filter(([, ms]) => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0)
    .map(([name, ms]) => `${name};dur=${Math.round(ms!)}`)
    .join(', ');
}
