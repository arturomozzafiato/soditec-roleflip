import { timingSafeEqual } from 'node:crypto';
import { grantUserSession } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { body, route } from '@/lib/http';
import { enrollStudent } from '@/lib/lms-store';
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
    if (requestedRole === 'teacher' && !validTeacherCode(data.teacherCode)) {
      throw new AppError(
        'Để đăng ký tài khoản Giảng viên mới, vui lòng nhập đúng Mã xác thực Giảng viên do quản trị viên cấp.',
        403,
      );
    }

    const passwordStr = String(data.password || '');
    if (passwordStr.length < 8) {
      throw new AppError('Mật khẩu cần có ít nhất 8 ký tự.', 400);
    }

    const user = registerUser({
      email: data.email,
      password: data.password,
      name: data.name,
      role: requestedRole,
      mssv: requestedRole === 'student' ? data.mssv : undefined,
    });
    if (user.role === 'student') {
      const sid = user.mssv || user.email;
      try {
        enrollStudent('course-v1:SoDiTEC+Latex01+2023-10', sid, user.name, user.email, 'honor', true);
      } catch {
        // Ignore if seed course is absent in isolated test DB.
      }
    }
    await grantUserSession(user);
    return { user };
  });
}
