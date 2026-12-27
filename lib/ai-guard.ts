import { reserveAiCall, type AiKind } from './ai-quota';
import { currentUser, isTeacher } from './auth';

/**
 * Google's load balancer appends "<visitor>, <balancer>" to whatever X-Forwarded-For the visitor sent, so
 * only the last two entries can be trusted. The first one is free text that anyone can change per request.
 */
export function clientAddress(req: Request): string {
  const hops = (req.headers.get('x-forwarded-for') || '').split(',').map((hop) => hop.trim()).filter(Boolean);
  return (hops.at(-2) ?? hops.at(-1) ?? 'unknown').slice(0, 64);
}

/** Call before any request that spends Gemini tokens or GPU time. Lecturers are not limited. */
export async function guardAiCall(req: Request, kind: AiKind): Promise<void> {
  const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
  if (teacher) return;
  reserveAiCall(user ? { tier: 'user', id: user.id } : { tier: 'guest', id: clientAddress(req) }, kind);
}
