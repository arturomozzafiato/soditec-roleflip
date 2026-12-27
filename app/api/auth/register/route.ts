import { timingSafeEqual } from 'node:crypto';
import { clientAddress } from '@/lib/ai-guard';
import { grantUserSession } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { isolatedDemo } from '@/lib/demo-access';
import { body, route } from '@/lib/http';
import { enrollInWelcomeCourse } from '@/lib/lms-store';
import { countAttempt, limitFailures } from '@/lib/rate-limit';
import { AppError, secret } from '@/lib/store';
import { registerUser } from '@/lib/users';

function validTeacherCode(raw: unknown): boolean {
  const input = String(raw || '').trim();
  if (!input) return false;
  if (isolatedDemo() && input === 'SODITEC-GV') return true;
  const expected = process.env.ROLEFLIP_TEACHER_CODE || secret('teacher-code');
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function POST(req: Request) {
  return route(async () => {
    const data = (await body(req)) as Record<string, unknown>;
    const requestedRole = data.role === 'teacher' ? 'teacher' : 'student';
    if (requestedRole === 'teacher') {
      await limitFailures([{ key: `code:${clientAddress(req)}`, max: 10 }], async () => {
        if (!validTeacherCode(data.teacherCode)) {
          throw new AppError(
            'Để đăng ký tài khoản Giảng viên mới, vui lòng nhập đúng Mã xác thực Giảng viên do quản trị viên cấp.',
            403,
          );
        }
      });
    }
    // A whole class can register behind one campus address, so this only stops floods.
    countAttempt(`register:${clientAddress(req)}`, 200, 3_600_000);

    const user = await registerUser({
      email: data.email,
      password: data.password,
      name: data.name,
      role: requestedRole,
      mssv: requestedRole === 'student' ? data.mssv : undefined,
    });
    enrollInWelcomeCourse(user);
    await grantUserSession(user);
    await flushDatabaseCloudSyncNow();
    return { user };
  });
}
