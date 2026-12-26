import { reserveAiCall, type AiKind } from './ai-quota';
import { currentUser, isTeacher } from './auth';

export function clientAddress(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim().slice(0, 64) || 'unknown';
}

/** Call before any request that spends Gemini tokens or GPU time. Lecturers are not limited. */
export async function guardAiCall(req: Request, kind: AiKind): Promise<void> {
  const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
  if (teacher) return;
  reserveAiCall(user ? { tier: 'user', id: user.id } : { tier: 'guest', id: clientAddress(req) }, kind);
}
