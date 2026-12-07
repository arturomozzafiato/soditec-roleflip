import { grantUserSession } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { enrollStudent } from '@/lib/lms-store';
import {
  verifyFirebaseIdTokenForUser,
  verifyGoogleIdTokenForUser,
  verifyMicrosoftAccessTokenForHustUser,
} from '@/lib/oauth';
import { AppError } from '@/lib/store';

export function POST(req: Request) {
  return route(async () => {
    const data = (await body(req)) as Record<string, unknown>;
    const provider = String(data.provider || '');

    let user = null;
    if (provider === 'firebase_google') {
      const token = typeof data.firebaseIdToken === 'string' ? data.firebaseIdToken.trim() : '';
      if (!token) throw new AppError('Thiếu Firebase ID Token từ phiên đăng nhập Google.', 401);
      user = await verifyFirebaseIdTokenForUser(token, false);
    } else if (provider === 'firebase_hust') {
      const token = typeof data.firebaseIdToken === 'string' ? data.firebaseIdToken.trim() : '';
      if (!token) throw new AppError('Thiếu Firebase ID Token từ phiên đăng nhập Microsoft.', 401);
      user = await verifyFirebaseIdTokenForUser(token, true);
    } else if (provider === 'gmail' || provider === 'google') {
      const idToken = typeof data.idToken === 'string' ? data.idToken.trim() : '';
      if (!idToken) {
        throw new AppError(
          'Bắt buộc xác thực trực tiếp qua cửa sổ tài khoản Google (không chấp nhận nhập email thủ công chưa xác minh).',
          401,
        );
      }
      user = await verifyGoogleIdTokenForUser(idToken);
    } else if (provider === 'hust_sso' || provider === 'microsoft') {
      const accessToken = typeof data.accessToken === 'string' ? data.accessToken.trim() : '';
      if (!accessToken) {
        throw new AppError(
          'Bắt buộc xác thực trực tiếp qua cổng Microsoft 365 Đại học Bách khoa Hà Nội (@sis.hust.edu.vn / @hust.edu.vn).',
          401,
        );
      }
      user = await verifyMicrosoftAccessTokenForHustUser(accessToken);
    } else {
      throw new AppError('Phương thức đăng nhập OAuth chưa được hỗ trợ.', 400);
    }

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
