import { NextResponse } from 'next/server';
import { grantUserSession } from '@/lib/auth';
import { signInErrorCode } from '@/lib/auth-errors';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { enrollInWelcomeCourse } from '@/lib/lms-store';
import {
  consumeOAuthStateCookie,
  destinationAfterSignIn,
  exchangeMicrosoftHustCodeForUser,
  resolvePublicOrigin,
} from '@/lib/oauth';
export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = resolvePublicOrigin(req);
  const oauthError = url.searchParams.get('error');
  const errorDesc = url.searchParams.get('error_description');

  if (oauthError) {
    const loginUrl = new URL('/login', origin);
    const cancelled = oauthError === 'access_denied';
    if (!cancelled)
      console.warn('[RoleFlip] Microsoft sign-in refused:', JSON.stringify((errorDesc || oauthError).slice(0, 200)));
    loginUrl.searchParams.set('error', cancelled ? 'cancelled' : 'failed');
    return NextResponse.redirect(loginUrl);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code) {
    const loginUrl = new URL('/login', origin);
    loginUrl.searchParams.set('error', 'failed');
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
    enrollInWelcomeCourse(user);
    await grantUserSession(user);
    await flushDatabaseCloudSyncNow();
    return NextResponse.redirect(new URL(destinationAfterSignIn(user, tx.nextPath), origin));
  } catch (err) {
    const loginUrl = new URL('/login', origin);
    console.warn('[RoleFlip] Microsoft sign-in failed:', err instanceof Error ? err.message : err);
    loginUrl.searchParams.set('error', signInErrorCode(err));
    return NextResponse.redirect(loginUrl);
  }
}
