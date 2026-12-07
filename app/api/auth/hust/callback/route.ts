import { NextResponse } from 'next/server';
import { grantUserSession } from '@/lib/auth';
import { enrollStudent } from '@/lib/lms-store';
import {
  consumeOAuthStateCookie,
  exchangeMicrosoftHustCodeForUser,
  resolvePublicOrigin,
} from '@/lib/oauth';
import { AppError } from '@/lib/store';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = resolvePublicOrigin(req);
  const oauthError = url.searchParams.get('error');
  const errorDesc = url.searchParams.get('error_description');

  if (oauthError) {
    const loginUrl = new URL('/login', origin);
    loginUrl.searchParams.set(
      'error',
      oauthError === 'access_denied'
        ? 'Bạn đã huỷ xác thực trên cổng Microsoft 365 Bách khoa.'
        : `Xác thực SSO Bách khoa không thành công (${errorDesc ? errorDesc.slice(0, 140) : oauthError}).`,
    );
    return NextResponse.redirect(loginUrl);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code) {
    const loginUrl = new URL('/login', origin);
    loginUrl.searchParams.set('error', 'Thiếu mã xác thực (code) trả về từ Microsoft 365.');
    return NextResponse.redirect(loginUrl);
  }

  try {
    const tx = await consumeOAuthStateCookie('hust', state);
    const redirectUri = `${origin}/api/auth/hust/callback`;
    const user = await exchangeMicrosoftHustCodeForUser({
      code,
      codeVerifier: tx.codeVerifier,
      redirectUri,
    });
    if (user.role === 'student') {
      const sid = user.mssv || user.email;
      try {
        enrollStudent('course-v1:SoDiTEC+Latex01+2023-10', sid, user.name, user.email, 'honor', true);
      } catch {}
    }
    await grantUserSession(user);

    const destination =
      tx.nextPath && !(tx.nextPath.startsWith('/teacher') && user.role !== 'teacher')
        ? tx.nextPath
        : user.role === 'teacher'
          ? '/teacher'
          : '/';
    return NextResponse.redirect(new URL(destination, origin));
  } catch (err) {
    const loginUrl = new URL('/login', origin);
    const msg =
      err instanceof AppError
        ? err.message
        : 'Xác thực SSO Bách khoa thất bại. Vui lòng kiểm tra lại cấu hình Microsoft Entra ID.';
    loginUrl.searchParams.set('error', msg);
    return NextResponse.redirect(loginUrl);
  }
}
