import { createHmac } from 'node:crypto';
import { AppError, db, secret } from './store';

/** Nothing is left until tomorrow. Asking too fast is a plain AppError: waiting a minute solves that. */
export class AiQuotaUsedUp extends AppError {
  constructor(text: string) {
    super(text, 429);
  }
}

export type AiKind = 'chat' | 'speech' | 'tts' | 'wake';
export type AiCaller = { tier: 'guest' | 'user'; id: string };

const MINUTE_MS = 60_000;
// One question can need several sentences of audio, so voice calls get a wider allowance.
const WEIGHT: Record<AiKind, number> = { chat: 1, speech: 1, tts: 4, wake: 4 };

function limit(name: string, fallback: number): number {
  const raw = (process.env[name] || '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : fallback;
}

export function aiLimits(tier: AiCaller['tier']) {
  return tier === 'guest'
    ? {
        perMinute: limit('ROLEFLIP_AI_GUEST_PER_MINUTE', 8),
        perDay: limit('ROLEFLIP_AI_GUEST_PER_DAY', 60),
        totalPerDay: limit('ROLEFLIP_AI_GUEST_TOTAL_PER_DAY', 2000),
      }
    : {
        perMinute: limit('ROLEFLIP_AI_USER_PER_MINUTE', 20),
        perDay: limit('ROLEFLIP_AI_USER_PER_DAY', 300),
        totalPerDay: limit('ROLEFLIP_AI_USER_TOTAL_PER_DAY', 5000),
      };
}

const shared = globalThis as typeof globalThis & { __rfAiMinute?: Map<string, number[]> };
const minuteCalls: Map<string, number[]> = (shared.__rfAiMinute ??= new Map());

/**
 * Counts one paid AI call, or refuses it. The per-caller limits slow one visitor down; the daily total
 * bounds the bill even when a flood comes from many addresses or forged ones.
 */
export function reserveAiCall(caller: AiCaller, kind: AiKind, now = Date.now()): void {
  const limits = aiLimits(caller.tier);
  const weight = WEIGHT[kind];
  const signInHint = caller.tier === 'guest' ? ' Đăng nhập để tiếp tục trò chuyện cùng Fein.' : '';

  // Store a keyed hash, never the visitor's address itself.
  const who = createHmac('sha256', secret('ai-quota')).update(`${caller.tier}:${caller.id}`).digest('base64url');
  const callerKey = `${kind}:${who}`;
  const totalKey = `${kind}:total:${caller.tier}`;

  for (const [key, times] of minuteCalls) {
    if (times[times.length - 1] <= now - MINUTE_MS) minuteCalls.delete(key);
  }
  const recent = (minuteCalls.get(callerKey) || []).filter((at) => at > now - MINUTE_MS);
  if (recent.length >= limits.perMinute * weight) {
    throw new AppError('Bạn hỏi hơi nhanh. Hãy chờ một phút rồi thử lại nhé.', 429);
  }

  const day = new Date(now + 7 * 3_600_000).toISOString().slice(0, 10); // Vietnam day
  const d = db();
  d.exec('CREATE TABLE IF NOT EXISTS ai_usage (day TEXT, subject TEXT, calls INTEGER NOT NULL, PRIMARY KEY(day, subject))');
  d.prepare('DELETE FROM ai_usage WHERE day < ?').run(day);
  const used = (subject: string) =>
    Number(d.prepare('SELECT calls FROM ai_usage WHERE day = ? AND subject = ?').get(day, subject)?.calls ?? 0);
  if (used(callerKey) >= limits.perDay * weight) {
    throw new AiQuotaUsedUp('Bạn đã dùng hết lượt hỏi Fein hôm nay.' + signInHint);
  }
  if (used(totalKey) >= limits.totalPerDay * weight) {
    throw new AiQuotaUsedUp('Fein đã hết lượt trả lời trong hôm nay.' + signInHint);
  }

  const count = d.prepare(
    'INSERT INTO ai_usage VALUES (?, ?, 1) ON CONFLICT(day, subject) DO UPDATE SET calls = calls + 1',
  );
  count.run(day, callerKey);
  count.run(day, totalKey);
  minuteCalls.set(callerKey, [...recent, now]);
}
