import { adminLogin, adminLogout, isAdmin } from '@/lib/auth';
import { body, field, route } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => ({
    isAdmin: await isAdmin(),
  }));
}

export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    const code = field(b.code, 120, 'mã Admin');
    await adminLogin(code);
    return { ok: true, role: 'admin' as const };
  });
}

export function DELETE() {
  return route(async () => {
    await adminLogout();
    return { ok: true };
  });
}
