import { AppError } from './store';

const shared = globalThis as typeof globalThis & { __rfAttempts?: Map<string, number[]> };
const attempts: Map<string, number[]> = (shared.__rfAttempts ??= new Map());
const LONGEST_WINDOW_MS = 3_600_000;
const FAILURE_WINDOW_MS = 10 * 60_000;
const WAIT = 'Bạn đã thử quá nhiều lần. Hãy chờ ít phút rồi thử lại.';

function recentAttempts(key: string, windowMs: number): number[] {
  const now = Date.now();
  if (attempts.size > 5_000) {
    for (const [k, times] of attempts) if (times[times.length - 1] <= now - LONGEST_WINDOW_MS) attempts.delete(k);
  }
  return (attempts.get(key) || []).filter((at) => at > now - windowMs);
}

/** Counts one attempt, or refuses it once `max` were made inside the window. */
export function countAttempt(key: string, max: number, windowMs: number, message = WAIT): void {
  const recent = recentAttempts(key, windowMs);
  if (recent.length >= max) throw new AppError(message, 429);
  attempts.set(key, [...recent, Date.now()]);
}

/**
 * Slows down guessing of passwords and access codes. Only refused attempts count, so people who sign in
 * normally from one shared address never block each other.
 */
export async function limitFailures<T>(limits: Array<{ key: string; max: number }>, attempt: () => T | Promise<T>): Promise<T> {
  for (const { key, max } of limits) {
    if (recentAttempts(key, FAILURE_WINDOW_MS).length >= max) throw new AppError(WAIT, 429);
  }
  try {
    return await attempt();
  } catch (error) {
    if (error instanceof AppError && (error.status === 401 || error.status === 403)) {
      for (const { key } of limits) attempts.set(key, [...recentAttempts(key, FAILURE_WINDOW_MS), Date.now()]);
    }
    throw error;
  }
}