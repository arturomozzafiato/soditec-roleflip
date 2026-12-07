import { grantUserSession } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { loginWithPassword } from '@/lib/users';

export function POST(req: Request) {
  return route(async () => {
    const data = (await body(req)) as Record<string, unknown>;
    const user = loginWithPassword(data.email, data.password);
    await grantUserSession(user);
    return { user };
  });
}
