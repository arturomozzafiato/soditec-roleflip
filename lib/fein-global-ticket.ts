import { createHmac, timingSafeEqual } from 'node:crypto';
import { DEFAULT_FEIN_VOICE_ID, normalizeFeinVoiceId, type FeinVoiceId } from './fein-voice-profiles';
import { secret } from './store';

// Short-lived in-memory pre-synthesis cache so Sentence 1 GPU audio starts generating BEFORE browser round-trip!
const inflightClauseAudio = new Map<string, { exp: number; promise: Promise<Buffer | null> }>();

function cacheKey(clause: string, voiceId?: unknown): string {
  const vid: FeinVoiceId = voiceId ? normalizeFeinVoiceId(voiceId) : DEFAULT_FEIN_VOICE_ID;
  return `${vid}|${clause.trim()}`;
}

export function setPrewarmedClauseAudio(
  clause: string,
  promise: Promise<Buffer | null>,
  voiceId?: unknown,
): void {
  const now = Date.now();
  for (const [k, v] of inflightClauseAudio) {
    if (v.exp < now) inflightClauseAudio.delete(k);
  }
  inflightClauseAudio.set(cacheKey(clause, voiceId), { exp: now + 45_000, promise });
}

export function consumePrewarmedClauseAudio(
  clause: string,
  voiceId?: unknown,
): Promise<Buffer | null> | null {
  const key = cacheKey(clause, voiceId);
  const entry = inflightClauseAudio.get(key);
  if (!entry) return null;
  inflightClauseAudio.delete(key);
  if (entry.exp < Date.now()) return null;
  return entry.promise;
}

/**
 * Prosody-Preserving Sentence Splitter:
 * Splits ONLY at complete sentence boundaries (`.`, `!`, `?`, `…`, `;`) — NEVER mid-sentence at commas `,`!
 * This guarantees 100% smooth, natural Vietnamese & English sentence intonation while still allowing
 * Sentence 1 (a concise 6–10 word opening sentence) to play immediately while Sentence 2 synthesizes in parallel.
 */
export function splitFastSpokenClauses(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= 68) return [clean];
  const sentences = clean
    .split(/(?<=[.!?…;])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return [clean];
  const merged: string[] = [];
  for (const sent of sentences) {
    if (merged.length > 0 && merged[merged.length - 1].split(/\s+/).length < 4) {
      merged[merged.length - 1] += ' ' + sent;
    } else {
      merged.push(sent);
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
