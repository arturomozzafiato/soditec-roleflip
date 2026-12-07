import { clearUserSession } from '@/lib/auth';
import { route } from '@/lib/http';

export function POST() {
  return route(async () => {
    await clearUserSession();
    return { ok: true };
  });
}
