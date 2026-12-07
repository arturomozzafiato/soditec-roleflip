import { NextResponse } from 'next/server';
import {
  buildGoogleAuthorizeUrl,
  getOAuthConfig,
  issueOAuthStateCookie,
  resolvePublicOrigin,
  sanitizeNextPath,
} from '@/lib/oauth';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = resolvePublicOrigin(req);
  const nextPath = sanitizeNextPath(url.searchParams.get('next'), '/');
  const cfg = getOAuthConfig();

  if (!cfg.googleRedirectReady) {
    const setupUrl = new URL('/login', origin);
    setupUrl.searchParams.set('setup', 'google');
    if (nextPath !== '/') setupUrl.searchParams.set('next', nextPath);
    return NextResponse.redirect(setupUrl);
  }

  const { state, codeChallenge } = await issueOAuthStateCookie('google', nextPath);
  const redirectUri = `${origin}/api/auth/google/callback`;
  const authorizeUrl = buildGoogleAuthorizeUrl({
    clientId: cfg.googleClientId,
    redirectUri,
    state,
    codeChallenge,
  });

  return NextResponse.redirect(authorizeUrl);
}
