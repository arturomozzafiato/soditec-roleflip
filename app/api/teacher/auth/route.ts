import { clientAddress } from '@/lib/ai-guard';
import { teacherLogin, teacherLogout } from '@/lib/auth';
import { body, field, route } from '@/lib/http';
import { limitFailures } from '@/lib/rate-limit';
export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    const code = field(b.code, 256, 'mã truy cập');
    await limitFailures([{ key: `code:${clientAddress(req)}`, max: 10 }], () => teacherLogin(code));
    return { ok: true };
  });
}
export function DELETE() {
  return route(async () => {
    await teacherLogout();
    return { ok: true };
  });
}
