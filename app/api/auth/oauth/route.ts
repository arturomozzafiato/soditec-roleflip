import { grantUserSession } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { enrollInWelcomeCourse } from '@/lib/lms-store';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { verifyFirebaseIdTokenForUser, verifyGoogleIdTokenForUser } from '@/lib/oauth';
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
    } else {
      throw new AppError('Phương thức đăng nhập OAuth chưa được hỗ trợ.', 400);
    }

    enrollInWelcomeCourse(user);
    await grantUserSession(user);
    await flushDatabaseCloudSyncNow();
    return { user };
  });
}
