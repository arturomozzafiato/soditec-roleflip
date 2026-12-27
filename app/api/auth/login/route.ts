import { clientAddress } from '@/lib/ai-guard';
import { grantUserSession } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { limitFailures } from '@/lib/rate-limit';
import { loginWithPassword } from '@/lib/users';

export function POST(req: Request) {
  return route(async () => {
    const data = (await body(req)) as Record<string, unknown>;
    const email = String(data.email || '').trim().toLowerCase().slice(0, 160);
    const address = clientAddress(req);
    const user = await limitFailures(
      [
        { key: `login:${address}:${email}`, max: 8 },
        { key: `login:${address}`, max: 60 },
      ],
      () => loginWithPassword(email, data.password),
    );
    await grantUserSession(user);
    return { user };
  });
}
