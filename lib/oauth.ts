import { createHash, createHmac, createVerify, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { AppError, db, secret } from './store';
import {
  extractHustMssv,
  getUserByEmail,
  loginWithGmail,
  loginWithHustSso,
  type PublicUser,
} from './users';

export interface StoredOAuthConfig {
  googleClientId?: string;
  googleClientSecret?: string;
  microsoftClientId?: string;
  microsoftClientSecret?: string;
  microsoftTenantId?: string;
}

export interface EffectiveOAuthConfig {
  googleClientId: string;
  googleClientSecret: string;
  microsoftClientId: string;
  microsoftClientSecret: string;
  microsoftTenantId: string;
  firebaseApiKey: string;
  firebaseAuthDomain: string;
  firebaseProjectId: string;
  firebaseGoogleReady: boolean;
  googleRedirectReady: boolean;
  googlePopupReady: boolean;
  hustRedirectReady: boolean;
}

const OAUTH_COOKIE_NAME = 'rf_oauth_tx';
const CONFIG_KEY = 'oauth-providers-json';

function readStoredConfig(): StoredOAuthConfig {
  try {
    const d = db();
    d.exec('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    const row = d.prepare('SELECT v FROM config WHERE k = ?').get(CONFIG_KEY) as
      | { v: string }
      | undefined;
    if (!row?.v) return {};
    const parsed = JSON.parse(row.v) as StoredOAuthConfig;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredOAuthConfig(patch: StoredOAuthConfig): EffectiveOAuthConfig {
  const current = readStoredConfig();
  const merged: StoredOAuthConfig = {
    googleClientId:
      patch.googleClientId !== undefined
        ? patch.googleClientId.trim()
        : current.googleClientId || '',
    googleClientSecret:
      patch.googleClientSecret !== undefined
        ? patch.googleClientSecret.trim()
        : current.googleClientSecret || '',
    microsoftClientId:
      patch.microsoftClientId !== undefined
        ? patch.microsoftClientId.trim()
        : current.microsoftClientId || '',
    microsoftClientSecret:
      patch.microsoftClientSecret !== undefined
        ? patch.microsoftClientSecret.trim()
        : current.microsoftClientSecret || '',
    microsoftTenantId:
      patch.microsoftTenantId !== undefined
        ? patch.microsoftTenantId.trim()
        : current.microsoftTenantId || '',
  };
  const d = db();
  d.exec('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  d.prepare('INSERT OR REPLACE INTO config (k, v) VALUES (?, ?)').run(
    CONFIG_KEY,
    JSON.stringify(merged),
  );
  return getOAuthConfig();
}

export function getOAuthConfig(): EffectiveOAuthConfig {
  const stored = readStoredConfig();
  const googleClientId = (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
    stored.googleClientId ||
    ''
  ).trim();
  const googleClientSecret = (
    process.env.GOOGLE_CLIENT_SECRET ||
    stored.googleClientSecret ||
    ''
  ).trim();
  const microsoftClientId = (
    process.env.MICROSOFT_CLIENT_ID ||
    process.env.HUST_SSO_CLIENT_ID ||
    stored.microsoftClientId ||
    ''
  ).trim();
  const microsoftClientSecret = (
    process.env.MICROSOFT_CLIENT_SECRET ||
    process.env.HUST_SSO_CLIENT_SECRET ||
    stored.microsoftClientSecret ||
    ''
  ).trim();
  const microsoftTenantId = (
    process.env.MICROSOFT_TENANT_ID ||
    process.env.HUST_SSO_TENANT_ID ||
    stored.microsoftTenantId ||
    'organizations'
  ).trim();

  const firebaseApiKey = (
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
    process.env.FIREBASE_API_KEY ||
    'AIzaSyAeNDm64I2jiytptuvsmkxK9r9kmXOi99Y'
  ).trim();
  const firebaseAuthDomain = (
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ||
    process.env.FIREBASE_AUTH_DOMAIN ||
    'roleflip-a4e00.firebaseapp.com'
  ).trim();
  const firebaseProjectId = (
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    process.env.FIREBASE_PROJECT_ID ||
    'roleflip-a4e00'
  ).trim();

  return {
    googleClientId,
    googleClientSecret,
    microsoftClientId,
    microsoftClientSecret,
    microsoftTenantId: microsoftTenantId || 'organizations',
    firebaseApiKey,
    firebaseAuthDomain,
    firebaseProjectId,
    firebaseGoogleReady: Boolean(firebaseApiKey && firebaseAuthDomain && firebaseProjectId),
    googleRedirectReady: Boolean(googleClientId && googleClientSecret),
    googlePopupReady: Boolean(googleClientId),
    hustRedirectReady: Boolean(microsoftClientId && microsoftClientSecret),
  };
}

export function isLocalOAuthRequest(req: Request): boolean {
  if (process.env.K_SERVICE) return false;
  const authority = req.headers.get('host') || new URL(req.url).host;
  const host = authority.replace(/:\d+$/, '').toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

export function publicOAuthProviderStatus(req: Request, isAdmin: boolean, cfg = getOAuthConfig()) {
  const origin = resolvePublicOrigin(req);
  return {
    googleRedirectReady: cfg.googleRedirectReady,
    googlePopupReady: cfg.googlePopupReady,
    googleClientId: cfg.googleClientId || null,
    firebaseGoogleReady: cfg.firebaseGoogleReady,
    firebaseConfig: cfg.firebaseGoogleReady
      ? { apiKey: cfg.firebaseApiKey, authDomain: cfg.firebaseAuthDomain, projectId: cfg.firebaseProjectId }
      : null,
    hustRedirectReady: cfg.hustRedirectReady,
    microsoftClientId: cfg.microsoftClientId || null,
    microsoftTenantId: cfg.microsoftTenantId,
    canConfigureInUi: isAdmin || isLocalOAuthRequest(req),
    callbackUrls: {
      origin,
      google: `${origin}/api/auth/google/callback`,
      hust: `${origin}/api/auth/hust/callback`,
    },
  };
}

export function resolvePublicOrigin(req: Request): string {
  const configured = (process.env.PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto || (forwardedHost.startsWith('127.0.0.1') || forwardedHost.startsWith('localhost') ? 'http' : 'https');
    return `${proto}://${forwardedHost}`;
  }
  const url = new URL(req.url);
  return url.origin;
}

export function sanitizeNextPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }
  return trimmed.slice(0, 300);
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

interface OAuthTransactionPayload {
  provider: 'google' | 'hust';
  state: string;
  codeVerifier: string;
  nextPath: string;
  exp: number;
}

function signPayload(encoded: string): string {
  const key = process.env.ROLEFLIP_COOKIE_SECRET?.trim() || secret('cookie-key');
  return createHmac('sha256', key).update(encoded).digest('base64url');
}

function safeEqualStr(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function encodeOAuthTransaction(tx: OAuthTransactionPayload): string {
  const body = Buffer.from(JSON.stringify(tx), 'utf8').toString('base64url');
  return `${body}.${signPayload(body)}`;
}

export function decodeOAuthTransaction(
  rawCookie: string | undefined,
  expectedProvider: 'google' | 'hust',
  returnedState: string | null,
): OAuthTransactionPayload {
  if (!rawCookie || !returnedState) {
    throw new AppError('Phiên xác thực OAuth đã hết hạn hoặc thiếu mã kiểm tra (state). Vui lòng thử lại.', 400);
  }
  const [body, mac] = rawCookie.split('.');
  if (!body || !mac || !safeEqualStr(signPayload(body), mac)) {
    throw new AppError('Chữ ký phiên OAuth không hợp lệ. Vui lòng đăng nhập lại.', 400);
  }
  let parsed: OAuthTransactionPayload;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OAuthTransactionPayload;
  } catch {
    throw new AppError('Dữ liệu phiên OAuth không hợp lệ.', 400);
  }
  if (
    parsed.provider !== expectedProvider ||
    !parsed.state ||
    !safeEqualStr(parsed.state, returnedState) ||
    !parsed.codeVerifier ||
    typeof parsed.exp !== 'number' ||
    parsed.exp < Date.now()
  ) {
    throw new AppError('Phiên đăng nhập OAuth đã hết hạn hoặc không khớp. Vui lòng thử lại.', 400);
  }
  return parsed;
}

export async function issueOAuthStateCookie(
  provider: 'google' | 'hust',
  nextPath: string,
): Promise<{ state: string; codeChallenge: string }> {
  const state = randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const value = encodeOAuthTransaction({
    provider,
    state,
    codeVerifier,
    nextPath: sanitizeNextPath(nextPath),
    exp: Date.now() + 10 * 60 * 1000,
  });
  (await cookies()).set(OAUTH_COOKIE_NAME, value, {
    path: '/',
    maxAge: 600,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.ROLEFLIP_SECURE_COOKIES === '1',
  });
  return { state, codeChallenge };
}

export async function consumeOAuthStateCookie(
  expectedProvider: 'google' | 'hust',
  returnedState: string | null,
): Promise<OAuthTransactionPayload> {
  const store = await cookies();
  const raw = store.get(OAUTH_COOKIE_NAME)?.value;
  store.delete(OAUTH_COOKIE_NAME);
  return decodeOAuthTransaction(raw, expectedProvider, returnedState);
}

export function buildGoogleAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('access_type', 'online');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export function buildMicrosoftHustAuthorizeUrl(params: {
  clientId: string;
  tenantId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  domainHint?: string;
}): string {
  const tenant = encodeURIComponent(params.tenantId || 'organizations');
  const url = new URL(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', 'openid profile email User.Read');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('domain_hint', params.domainHint || 'sis.hust.edu.vn');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

const VERIFIED_STAFF_EMAILS = new Set([
  'giangvien@hust.edu.vn',
]);

function extraStaffEmails(): Set<string> {
  const raw = process.env.ROLEFLIP_STAFF_EMAILS || '';
  const set = new Set(VERIFIED_STAFF_EMAILS);
  for (const part of raw.split(/[,;\s]+/)) {
    const clean = part.trim().toLowerCase();
    if (clean) set.add(clean);
  }
  return set;
}

export async function exchangeGoogleCodeForUser(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<PublicUser> {
  const cfg = getOAuthConfig();
  if (!cfg.googleClientId || !cfg.googleClientSecret) {
    throw new AppError('Chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET.', 503);
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: cfg.googleClientId,
      client_secret: cfg.googleClientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: params.codeVerifier,
    }),
    signal: AbortSignal.timeout(10000),
    cache: 'no-store',
  }).catch(() => null);

  if (!tokenRes || !tokenRes.ok) {
    throw new AppError('Không thể đổi mã xác thực với máy chủ Google OAuth.', 401);
  }

  const tokens = (await tokenRes.json()) as {
    access_token?: string;
    id_token?: string;
  };
  if (!tokens.access_token) {
    throw new AppError('Google không trả về access_token hợp lệ.', 401);
  }

  const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  }).catch(() => null);

  if (!profileRes || !profileRes.ok) {
    throw new AppError('Không đọc được hồ sơ tài khoản từ Google OpenID Connect.', 401);
  }

  const profile = (await profileRes.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  const email = String(profile.email || '').trim().toLowerCase();
  if (!email || profile.email_verified !== true) {
    throw new AppError('Tài khoản Google của bạn chưa xác minh địa chỉ email.', 401);
  }

  // If user happens to sign in via Google Workspace with @hust.edu.vn / @sis.hust.edu.vn, route appropriately;
  // otherwise provision/sign in as verified Google/Gmail user!
  const existing = getUserByEmail(email);
  const staffList = extraStaffEmails();
  const safeRole: 'student' | 'teacher' =
    existing?.role === 'teacher' || staffList.has(email) ? 'teacher' : 'student';

  return upsertVerifiedGoogleAccount({
    email,
    name: profile.name || '',
    role: safeRole,
  });
}

export async function verifyGoogleIdTokenForUser(idToken: string): Promise<PublicUser> {
  const cfg = getOAuthConfig();
  if (!cfg.googleClientId) {
    throw new AppError('Máy chủ chưa cấu hình GOOGLE_CLIENT_ID.', 503);
  }

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`,
    { signal: AbortSignal.timeout(8000), cache: 'no-store' },
  ).catch(() => null);

  if (!res || !res.ok) {
    throw new AppError('Không xác thực được Google ID Token. Vui lòng đăng nhập lại.', 401);
  }

  const payload = (await res.json()) as Record<string, string>;
  if (payload.aud !== cfg.googleClientId) {
    throw new AppError('Google ID Token không thuộc ứng dụng này (sai Client ID).', 401);
  }
  if (
    payload.iss !== 'accounts.google.com' &&
    payload.iss !== 'https://accounts.google.com'
  ) {
    throw new AppError('Nguồn phát hành Google ID Token không hợp lệ.', 401);
  }
  if (Number(payload.exp || 0) * 1000 < Date.now()) {
    throw new AppError('Phiên xác thực Google đã hết hạn. Vui lòng thử lại.', 401);
  }
  if (payload.email_verified !== 'true') {
    throw new AppError('Địa chỉ email trên tài khoản Google chưa được xác minh.', 401);
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const existing = getUserByEmail(email);
  const staffList = extraStaffEmails();
  const safeRole: 'student' | 'teacher' =
    existing?.role === 'teacher' || staffList.has(email) ? 'teacher' : 'student';

  return upsertVerifiedGoogleAccount({
    email,
    name: payload.name || '',
    role: safeRole,
  });
}

async function upsertVerifiedGoogleAccount(params: {
  email: string;
  name: string;
  role: 'student' | 'teacher';
}): Promise<PublicUser> {
  const { email, name, role } = params;
  if (email.endsWith('@sis.hust.edu.vn') || email.endsWith('@hust.edu.vn')) {
    return loginWithHustSso({ email, name, role });
  }
  // Support both @gmail.com/@googlemail.com AND Google Workspace custom domains verified by Google OIDC
  if (email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')) {
    return loginWithGmail({ email, name, role });
  }
  const d = db();
  const existing = getUserByEmail(email);
  if (existing) return existing;
  const id = randomBytes(16).toString('hex');
  const displayName = name.trim() || email.split('@')[0];
  const createdAt = new Date().toISOString();
  d.prepare(
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)',
  ).run(id, email, displayName, role, 'gmail', extractHustMssv(email), createdAt);
  return {
    id,
    email,
    name: displayName,
    role,
    provider: 'gmail',
    mssv: extractHustMssv(email),
    createdAt,
  };
}

export async function exchangeMicrosoftHustCodeForUser(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<PublicUser> {
  const cfg = getOAuthConfig();
  if (!cfg.microsoftClientId || !cfg.microsoftClientSecret) {
    throw new AppError('Chưa cấu hình MICROSOFT_CLIENT_ID và MICROSOFT_CLIENT_SECRET cho SSO Bách khoa.', 503);
  }

  const tenant = encodeURIComponent(cfg.microsoftTenantId || 'organizations');
  const tokenRes = await fetch(
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.microsoftClientId,
        client_secret: cfg.microsoftClientSecret,
        code: params.code,
        redirect_uri: params.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: params.codeVerifier,
        scope: 'openid profile email User.Read',
      }),
      signal: AbortSignal.timeout(10000),
      cache: 'no-store',
    },
  ).catch(() => null);

  if (!tokenRes || !tokenRes.ok) {
    throw new AppError('Không thể đổi mã xác thực với cổng Microsoft 365 / Entra ID.', 401);
  }

  const tokens = (await tokenRes.json()) as { access_token?: string };
  if (!tokens.access_token) {
    throw new AppError('Microsoft Entra ID không trả về access_token hợp lệ.', 401);
  }

  return verifyMicrosoftAccessTokenForHustUser(tokens.access_token);
}

let cachedFirebaseCerts: { expiresAt: number; certs: Record<string, string> } | null = null;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > Date.now()) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(8000), cache: 'no-store' },
  ).catch(() => null);
  if (!res || !res.ok) {
    throw new AppError('Không tải được chứng chỉ công khai X.509 từ Google SecureToken.', 503);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  cachedFirebaseCerts = { expiresAt: Date.now() + ttlMs, certs };
  return certs;
}

export async function verifyFirebaseIdTokenForUser(
  firebaseIdToken: string,
  requireHustDomain = false,
): Promise<PublicUser> {
  const cfg = getOAuthConfig();
  if (!cfg.firebaseProjectId) {
    throw new AppError('Chưa cấu hình FIREBASE_PROJECT_ID.', 503);
  }
  const parts = firebaseIdToken.trim().split('.');
  if (parts.length !== 3) {
    throw new AppError('Định dạng Firebase ID Token không hợp lệ.', 401);
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new AppError('Không đọc được nội dung Firebase ID Token.', 401);
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new AppError('Thuật toán ký Firebase ID Token không hợp lệ.', 401);
  }

  const certs = await fetchFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new AppError('Không tìm thấy khoá công khai tương ứng cho Firebase ID Token.', 401);
  }

  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
  if (!signatureValid) {
    throw new AppError('Chữ ký số RSA-SHA256 của Firebase ID Token không hợp lệ.', 401);
  }

  const expectedIssuer = `https://securetoken.google.com/${cfg.firebaseProjectId}`;
  if (payload.aud !== cfg.firebaseProjectId || payload.iss !== expectedIssuer) {
    throw new AppError('Firebase ID Token không thuộc dự án RoleFlip.', 401);
  }
  if (!payload.exp || payload.exp * 1000 < Date.now() - 5000) {
    throw new AppError('Phiên xác thực đã hết hạn. Vui lòng đăng nhập lại.', 401);
  }

  const email = String(payload.email || '').trim().toLowerCase();
  if (!email || payload.email_verified === false) {
    throw new AppError('Tài khoản của bạn chưa cung cấp địa chỉ email đã xác minh.', 401);
  }

  if (requireHustDomain) {
    if (!email.endsWith('@sis.hust.edu.vn') && !email.endsWith('@hust.edu.vn')) {
      throw new AppError(
        `Tài khoản (${email}) không thuộc Đại học Bách khoa Hà Nội (@sis.hust.edu.vn hoặc @hust.edu.vn).`,
        403,
      );
    }
    const existing = getUserByEmail(email);
    const role: 'student' | 'teacher' =
      existing?.role === 'teacher' || existing?.role === 'admin'
        ? 'teacher'
        : existing?.role === 'student'
          ? 'student'
          : email.endsWith('@hust.edu.vn') && !email.endsWith('@sis.hust.edu.vn')
            ? 'teacher'
            : 'student';
    return loginWithHustSso({ email, name: payload.name || '', role });
  }

  const existing = getUserByEmail(email);
  const staffList = extraStaffEmails();
  const safeRole: 'student' | 'teacher' =
    existing?.role === 'teacher' || staffList.has(email) ? 'teacher' : 'student';

  return upsertVerifiedGoogleAccount({
    email,
    name: payload.name || '',
    role: safeRole,
  });
}

export async function verifyMicrosoftAccessTokenForHustUser(
  accessToken: string,
): Promise<PublicUser> {
  const meRes = await fetch('https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName', {
    headers: { Authorization: `Bearer ${accessToken.trim()}` },
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  }).catch(() => null);

  if (!meRes || !meRes.ok) {
    throw new AppError('Không thể xác minh tài khoản Microsoft 365 qua Microsoft Graph.', 401);
  }

  const profile = (await meRes.json()) as {
    displayName?: string;
    mail?: string | null;
    userPrincipalName?: string | null;
  };

  const candidates = [profile.mail, profile.userPrincipalName]
    .filter((v): v is string => typeof v === 'string' && v.includes('@'))
    .map((v) => v.trim().toLowerCase());

  const hustEmail = candidates.find(
    (e) => e.endsWith('@sis.hust.edu.vn') || e.endsWith('@hust.edu.vn'),
  );

  if (!hustEmail) {
    const shown = candidates[0] || 'tài khoản vừa chọn';
    throw new AppError(
      `Tài khoản Microsoft (${shown}) không thuộc tên miền Đại học Bách khoa Hà Nội (@sis.hust.edu.vn hoặc @hust.edu.vn).`,
      403,
    );
  }

  // Because Microsoft Entra ID cryptographically authenticated ownership of @hust.edu.vn vs @sis.hust.edu.vn:
  // - @sis.hust.edu.vn -> student (with automatic MSSV extraction)
  // - @hust.edu.vn -> teacher (official lecturer/staff domain verified by HUST Microsoft 365!)
  const existing = getUserByEmail(hustEmail);
  const role: 'student' | 'teacher' =
    existing?.role === 'teacher' || existing?.role === 'admin'
      ? 'teacher'
      : existing?.role === 'student'
        ? 'student'
        : hustEmail.endsWith('@hust.edu.vn') && !hustEmail.endsWith('@sis.hust.edu.vn')
          ? 'teacher'
          : 'student';

  return loginWithHustSso({
    email: hustEmail,
    name: profile.displayName || '',
    role,
  });
}
