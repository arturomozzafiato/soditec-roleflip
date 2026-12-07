import { teacherLogin, teacherLogout } from '@/lib/auth';
import { body, field, route } from '@/lib/http';
export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    await teacherLogin(field(b.code, 256, 'mã truy cập'));
    return { ok: true };
  });
}
export function DELETE() {
  return route(async () => {
    await teacherLogout();
    return { ok: true };
  });
}
