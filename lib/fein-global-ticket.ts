import { createHmac, timingSafeEqual } from 'node:crypto';
import { OFF_TOPIC_SENTENCES } from './fein-scope';
import { DEFAULT_FEIN_VOICE_ID, normalizeFeinVoiceId, type FeinVoiceId } from './fein-voice-profiles';
import { secret } from './store';

// Short-lived in-memory pre-synthesis cache so Sentence 1 & Sentence 2 GPU audio start generating BEFORE browser round-trip!
const MAX_PREWARM_ENTRIES = 80;
const PREWARM_TTL_MS = 90_000;
/** Refusals always sound the same, so asking for jokes all day must not keep the GPU busy. */
const REFUSAL_TTL_MS = 24 * 3_600_000;
const refusals = new Set<string>(OFF_TOPIC_SENTENCES);
const inflightClauseAudio = new Map<string, { exp: number; promise: Promise<Buffer | null> }>();

function cacheKey(clause: string, voiceId?: unknown): string {
  const vid: FeinVoiceId = voiceId ? normalizeFeinVoiceId(voiceId) : DEFAULT_FEIN_VOICE_ID;
  return `${vid}|${clause.replace(/\s+/g, ' ').trim()}`;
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
  const key = cacheKey(clause, voiceId);
  if (!inflightClauseAudio.has(key) && inflightClauseAudio.size >= MAX_PREWARM_ENTRIES) {
    const oldest = inflightClauseAudio.keys().next().value;
    if (oldest) inflightClauseAudio.delete(oldest);
  }
  // Evict failed/null entries automatically so subsequent calls can retry cleanly.
  const guarded = promise.then((buf) => {
    if (!buf || buf.byteLength === 0) {
      const current = inflightClauseAudio.get(key);
      if (current?.promise === guarded) inflightClauseAudio.delete(key);
    }
    return buf;
  });
  const keepMs = refusals.has(clause) ? REFUSAL_TTL_MS : PREWARM_TTL_MS;
  inflightClauseAudio.set(key, { exp: now + keepMs, promise: guarded });
}

export function consumePrewarmedClauseAudio(
  clause: string,
  voiceId?: unknown,
): Promise<Buffer | null> | null {
  const key = cacheKey(clause, voiceId);
  const entry = inflightClauseAudio.get(key);
  if (!entry) return null;
  if (entry.exp < Date.now()) {
    inflightClauseAudio.delete(key);
    return null;
  }
  return entry.promise;
}

/**
 * Prosody-Preserving Sentence Splitter:
 * Splits at EVERY complete sentence boundary (`.`, `!`, `?`, `…`, `;`) — even when total reply length is short —
 * so Sentence 1 is ALWAYS synthesized and spoken immediately while Sentence 2 synthesizes in parallel,
 * without ever chopping mid-sentence at commas `,`!
 */
export function splitFastSpokenClauses(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean
    .split(/(?<=[.!?…;])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return [clean];
  const merged: string[] = [];
  for (const sent of sentences) {
    if (merged.length > 0 && merged[merged.length - 1].split(/\s+/).length < 3) {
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
