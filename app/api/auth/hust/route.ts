import { NextResponse } from 'next/server';
import {
  buildMicrosoftHustAuthorizeUrl,
  getOAuthConfig,
  issueOAuthStateCookie,
  resolvePublicOrigin,
  sanitizeNextPath,
} from '@/lib/oauth';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = resolvePublicOrigin(req);
  const nextPath = sanitizeNextPath(url.searchParams.get('next'), '/');
  const domainHint =
    url.searchParams.get('hint') === 'hust.edu.vn' ? 'hust.edu.vn' : 'sis.hust.edu.vn';
  const cfg = getOAuthConfig();

  if (!cfg.hustRedirectReady) {
    const setupUrl = new URL('/login', origin);
    setupUrl.searchParams.set('setup', 'hust');
    if (nextPath !== '/') setupUrl.searchParams.set('next', nextPath);
    return NextResponse.redirect(setupUrl);
  }

  const { state, codeChallenge } = await issueOAuthStateCookie('hust', nextPath);
  const redirectUri = `${origin}/api/auth/hust/callback`;
  const authorizeUrl = buildMicrosoftHustAuthorizeUrl({
    clientId: cfg.microsoftClientId,
    tenantId: cfg.microsoftTenantId,
    redirectUri,
    state,
    codeChallenge,
    domainHint,
  });

  return NextResponse.redirect(authorizeUrl);
}
