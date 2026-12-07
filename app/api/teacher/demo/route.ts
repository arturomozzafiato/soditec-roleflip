import { teacherLogin } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { route } from '@/lib/http';
import { AppError, secret } from '@/lib/store';

export async function POST(request: Request) {
  return route(async () => {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host') || '';
    const loopback = /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host);
    if (!isolatedDemo() || !loopback || (origin && new URL(origin).host !== host)) {
      throw new AppError('Phòng trải nghiệm chưa được mở trên máy này.', 403);
    }
    await teacherLogin(process.env.ROLEFLIP_TEACHER_CODE || secret('teacher-code'));
    return { ok: true };
  });
}

