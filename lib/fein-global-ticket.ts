import { createHmac, timingSafeEqual } from 'node:crypto';
import { secret } from './store';

// Short-lived in-memory pre-synthesis cache so Clause 1 GPU audio starts generating BEFORE browser round-trip!
const inflightClauseAudio = new Map<string, { exp: number; promise: Promise<Buffer | null> }>();

export function setPrewarmedClauseAudio(clause: string, promise: Promise<Buffer | null>): void {
  const now = Date.now();
  for (const [k, v] of inflightClauseAudio) {
    if (v.exp < now) inflightClauseAudio.delete(k);
  }
  inflightClauseAudio.set(clause.trim(), { exp: now + 45_000, promise });
}

export function consumePrewarmedClauseAudio(clause: string): Promise<Buffer | null> | null {
  const key = clause.trim();
  const entry = inflightClauseAudio.get(key);
  if (!entry) return null;
  inflightClauseAudio.delete(key);
  if (entry.exp < Date.now()) return null;
  return entry.promise;
}

export function splitFastSpokenClauses(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= 75) return [clean];
  const parts = clean
    .split(/(?<=[.!?…;:])\s+|(?<=,)\s+(?=\S+\s+\S+\s+\S+)/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length <= 1) return [clean];
  const merged: string[] = [];
  for (const p of parts) {
    if (merged.length > 0 && merged[merged.length - 1].split(/\s+/).length < 6) {
      merged[merged.length - 1] += ' ' + p;
    } else {
      merged.push(p);
    }
  }
  return merged;
}

export function signGlobalFeinTicket(text: string, expMs = Date.now() + 20 * 60_000): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const payload = `${expMs}.${Buffer.from(clean, 'utf8').toString('base64url')}`;
  const sig = createHmac('sha256', secret('fein-global-tts')).update(payload).digest('base64url');
  return `${expMs}.${sig}`;
}

export function verifyGlobalFeinTicket(text: string, ticket: unknown): boolean {
  if (typeof ticket !== 'string' || !ticket.includes('.')) return false;
  const [expStr, sig] = ticket.split('.', 2);
  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return false;
  const clean = text.replace(/\s+/g, ' ').trim();
  const payload = `${expMs}.${Buffer.from(clean, 'utf8').toString('base64url')}`;
  const expected = createHmac('sha256', secret('fein-global-tts')).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}
