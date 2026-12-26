import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { findAdminVoiceProfileByEmail } from './fein-voice-profiles';
import { AppError, db } from './store';

export type AuthProvider = 'email' | 'gmail' | 'hust_sso' | 'sis_sso';
export type UserRole = 'student' | 'teacher' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  provider: AuthProvider;
  mssv: string | null;
  createdAt: string;
}

export interface UserNotification {
  id: string;
  userId: string;
  title: string;
  body: string;
  href: string;
  kind: string;
  read: boolean;
  createdAt: string;
}

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  provider: AuthProvider;
  mssv: string | null;
  password_hash: string | null;
  salt: string | null;
  created_at: string;
};

let usersInitializedDb: ReturnType<typeof db> | undefined;

function hashPassword(password: string, salt: string) {
  return scryptSync(password, salt, 64).toString('base64url');
}

function usersDb() {
  const d = db();
  if (usersInitializedDb === d) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      provider TEXT NOT NULL,
      mssv TEXT,
      password_hash TEXT,
      salt TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      href TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'course_ready',
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS password_resets (
      user_id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  const columns = d.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === 'sessions_valid_from')) {
    d.exec('ALTER TABLE users ADD COLUMN sessions_valid_from INTEGER NOT NULL DEFAULT 0');
  }

  const now = '2026-01-15T08:00:00.000Z';
  const ins = d.prepare(
    'INSERT OR IGNORE INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  // Always ensure primary admin account exists
  ins.run(
    'user-admin-minh',
    'minhtn.edu@gmail.com',
    'Trịnh Nhật Minh',
    'admin',
    'gmail',
    null,
    null,
    null,
    now,
  );

  const shouldSeedDemoUsers =
    process.env.ROLEFLIP_SEED_DEMO === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
  if (shouldSeedDemoUsers) {
    const seedSalt = 'roleflip-hust-seed-salt';
    const seedHash = hashPassword('Hust@2026', seedSalt);
    ins.run(
      'user-hust-lecturer',
      'giangvien@hust.edu.vn',
      'TS. Nguyễn Văn Giảng',
      'teacher',
      'hust_sso',
      null,
      seedHash,
      seedSalt,
      now,
    );
    ins.run(
      'user-sis-student',
      'minh.tn2614819@sis.hust.edu.vn',
      'Trần Nhật Minh',
      'student',
      'sis_sso',
      '202614819',
      seedHash,
      seedSalt,
      now,
    );
    ins.run(
      'user-admin-linh',
      'buil65690@gmail.com',
      'Bùi Khánh Linh',
      'admin',
      'gmail',
      null,
      null,
      null,
      now,
    );
    ins.run(
      'user-admin-hoang',
      'duonghuyhoang810@gmail.com',
      'Dương Huy Hoàng',
      'admin',
      'gmail',
      null,
      null,
      null,
      now,
    );
    ins.run(
      'user-admin-vy',
      'ngminhvy08@gmail.com',
      'Nguyễn Minh Vy',
      'admin',
      'gmail',
      null,
      null,
      null,
      now,
    );
  }

  usersInitializedDb = d;
  return d;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    provider: row.provider,
    mssv: row.mssv ?? null,
    createdAt: row.created_at,
  };
}

export function extractHustMssv(email: string): string | null {
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return null;
  const fullMatch = local.match(/(20\d{6,7})/);
  if (fullMatch) return fullMatch[1];
  if (domain === 'sis.hust.edu.vn') {
    const shortMatch = local.match(/(\d{2})(\d{4,5})$/);
    if (shortMatch) return `20${shortMatch[1]}${shortMatch[2]}`;
  }
  return null;
}

function normalizeEmail(raw: unknown): string {
  const email = String(raw || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) {
    throw new AppError('Vui lòng nhập địa chỉ email hợp lệ.', 400);
  }
  return email;
}

function inferDisplayName(email: string, fallback?: unknown): string {
  const provided = String(fallback || '').trim();
  if (provided.length >= 2) return provided.slice(0, 80);
  const local = email.split('@')[0] || 'Người dùng';
  const cleaned = local
    .replace(/\d+/g, '')
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!cleaned) return local.slice(0, 40);
  return cleaned
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 80);
}

export function getUserById(id: string): PublicUser | null {
  const row = usersDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return row ? toPublicUser(row) : null;
}

export function getUserByEmail(email: string): PublicUser | null {
  const row = usersDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  return row ? toPublicUser(row) : null;
}

export function registerUser(input: {
  email: unknown;
  password: unknown;
  name: unknown;
  role?: unknown;
  mssv?: unknown;
}): PublicUser {
  const email = normalizeEmail(input.email);
  const password = String(input.password || '');
  if (password.length < 6 || password.length > 128) {
    throw new AppError('Mật khẩu cần có ít nhất 6 ký tự.', 400);
  }
  const name = String(input.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new AppError('Vui lòng nhập họ và tên (từ 2 đến 80 ký tự).', 400);
  }
  // This form does not prove who owns the address, so it must never create or take over an account
  // that carries rights: admins and existing Google/SSO accounts sign in through their provider.
  if (findAdminVoiceProfileByEmail(email)) {
    throw new AppError('Email này dành cho quản trị viên. Vui lòng bấm “Tiếp tục với Google”.', 403);
  }
  const role: UserRole = input.role === 'teacher' ? 'teacher' : 'student';
  const d = usersDb();
  const existing = d.prepare('SELECT password_hash FROM users WHERE email = ?').get(email) as
    | { password_hash: string | null }
    | undefined;
  if (existing) {
    throw new AppError(
      existing.password_hash
        ? 'Email này đã được đăng ký. Vui lòng đăng nhập.'
        : 'Email này đã có tài khoản qua Google hoặc SSO Bách khoa. Vui lòng đăng nhập bằng cách đó.',
      409,
    );
  }

  const rawMssv = String(input.mssv || '').trim();
  let mssv = rawMssv
    ? rawMssv.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)
    : extractHustMssv(email);
  // Course progress is keyed by student ID, so sharing one would open another student's work.
  if (mssv && d.prepare('SELECT 1 FROM users WHERE mssv = ?').get(mssv)) {
    if (!rawMssv) mssv = null;
    else throw new AppError('Mã số sinh viên này đã thuộc một tài khoản khác. Hãy kiểm tra lại hoặc để trống.', 409);
  }

  const provider: AuthProvider = email.endsWith('@sis.hust.edu.vn')
    ? 'sis_sso'
    : email.endsWith('@hust.edu.vn')
      ? 'hust_sso'
      : email.endsWith('@gmail.com') || email.endsWith('@googlemail.com')
        ? 'gmail'
        : 'email';

  const salt = randomBytes(16).toString('base64url');
  const passwordHash = hashPassword(password, salt);
  const id = randomUUID();
  const createdAt = new Date().toISOString();

  d.prepare(
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(id, email, name, role, provider, mssv || null, passwordHash, salt, createdAt);

  return { id, email, name, role, provider, mssv: mssv || null, createdAt };
}

export const RESET_MINUTES = 30;

function resetTokenHash(token: string) {
  return createHash('sha256').update(token).digest('base64url');
}

/** Returns a one-time token for the owner of the mailbox, or null when no account uses this email. */
export function createPasswordReset(emailInput: unknown): { email: string; name: string; token: string } | null {
  const user = getUserByEmail(normalizeEmail(emailInput));
  if (!user) return null;
  const token = randomBytes(32).toString('base64url');
  usersDb()
    .prepare('INSERT OR REPLACE INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
    .run(user.id, resetTokenHash(token), Date.now() + RESET_MINUTES * 60_000);
  return { email: user.email, name: user.name, token };
}

export function resetPasswordWithToken(tokenInput: unknown, passwordInput: unknown): void {
  const password = String(passwordInput || '');
  if (password.length < 8 || password.length > 128) {
    throw new AppError('Mật khẩu cần có từ 8 đến 128 ký tự.', 400);
  }
  const d = usersDb();
  const row = d
    .prepare('DELETE FROM password_resets WHERE token_hash = ? RETURNING user_id, expires_at')
    .get(resetTokenHash(String(tokenInput || ''))) as { user_id: string; expires_at: number } | undefined;
  if (!row || row.expires_at < Date.now()) {
    throw new AppError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.', 400);
  }
  const salt = randomBytes(16).toString('base64url');
  d.prepare('UPDATE users SET password_hash = ?, salt = ?, sessions_valid_from = ? WHERE id = ?').run(
    hashPassword(password, salt),
    salt,
    Date.now(),
    row.user_id,
  );
}

/** False for sessions opened before the last password reset. */
export function isUserSessionCurrent(userId: string, issuedAt: number): boolean {
  const row = usersDb().prepare('SELECT sessions_valid_from FROM users WHERE id = ?').get(userId) as
    | { sessions_valid_from: number }
    | undefined;
  return Boolean(row && issuedAt >= row.sessions_valid_from);
}

export function loginWithPassword(emailInput: unknown, passwordInput: unknown): PublicUser {
  const email = normalizeEmail(emailInput);
  const password = String(passwordInput || '');
  if (!password) throw new AppError('Vui lòng nhập mật khẩu.', 400);

  const row = usersDb().prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!row) {
    throw new AppError('Email hoặc mật khẩu chưa đúng.', 401);
  }
  if (!row.password_hash || !row.salt) {
    throw new AppError(
      'Tài khoản này được tạo qua Gmail hoặc SSO Bách khoa. Hãy chọn phương thức đăng nhập tương ứng.',
      401,
    );
  }
  const actual = Buffer.from(hashPassword(password, row.salt));
  const expected = Buffer.from(row.password_hash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError('Email hoặc mật khẩu chưa đúng.', 401);
  }
  return toPublicUser(row);
}

export async function loginWithGmail(input: {
  email?: unknown;
  name?: unknown;
  role?: unknown;
  idToken?: unknown;
}): Promise<PublicUser> {
  let email = '';
  let verifiedName = '';

  if (typeof input.idToken === 'string' && input.idToken.trim()) {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(input.idToken.trim())}`,
      { signal: AbortSignal.timeout(8000), cache: 'no-store' },
    ).catch(() => null);
    if (!res || !res.ok) {
      throw new AppError('Không xác thực được phiên Google. Vui lòng thử lại.', 401);
    }
    const payload = (await res.json()) as Record<string, string>;
    if (
      process.env.GOOGLE_CLIENT_ID &&
      payload.aud &&
      payload.aud !== process.env.GOOGLE_CLIENT_ID
    ) {
      throw new AppError('Google Client ID không khớp cấu hình máy chủ.', 401);
    }
    email = normalizeEmail(payload.email);
    verifiedName = payload.name || '';
  } else {
    email = normalizeEmail(input.email);
    if (!email.endsWith('@gmail.com') && !email.endsWith('@googlemail.com')) {
      throw new AppError('Đăng nhập Gmail chỉ chấp nhận địa chỉ @gmail.com.', 400);
    }
  }

  const matchedAdmin = findAdminVoiceProfileByEmail(email);
  const d = usersDb();
  const existing = d.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (existing) {
    if (matchedAdmin && existing.role !== 'admin') {
      d.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existing.id);
      existing.role = 'admin';
    } else if (input.role === 'teacher' && existing.role === 'student') {
      d.prepare('UPDATE users SET role = ? WHERE id = ?').run('teacher', existing.id);
      existing.role = 'teacher';
    }
    return toPublicUser(existing);
  }

  const id = randomUUID();
  const name = inferDisplayName(email, verifiedName || input.name || matchedAdmin?.fullName);
  const role: UserRole = matchedAdmin ? 'admin' : input.role === 'teacher' ? 'teacher' : 'student';
  const createdAt = new Date().toISOString();
  d.prepare(
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)',
  ).run(id, email, name, role, 'gmail', null, createdAt);
  return { id, email, name, role, provider: 'gmail', mssv: null, createdAt };
}

export function loginWithHustSso(input: {
  email: unknown;
  name?: unknown;
  role?: unknown;
}): PublicUser {
  const email = normalizeEmail(input.email);
  const isSis = email.endsWith('@sis.hust.edu.vn');
  const isStaffDomain = email.endsWith('@hust.edu.vn');

  if (!isSis && !isStaffDomain) {
    throw new AppError(
      'SSO Đại học Bách khoa Hà Nội chỉ chấp nhận email @hust.edu.vn hoặc @sis.hust.edu.vn.',
      400,
    );
  }

  const provider: AuthProvider = isSis ? 'sis_sso' : 'hust_sso';
  const mssv = extractHustMssv(email);
  const requestedRole: UserRole | undefined =
    input.role === 'teacher' ? 'teacher' : input.role === 'student' ? 'student' : undefined;
  const defaultRole: UserRole = isSis ? 'student' : 'teacher';

  const d = usersDb();
  const existing = d.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (existing) {
    const nextRole = existing.role === 'admin' ? 'admin' : (requestedRole ?? existing.role);
    const nextMssv = existing.mssv || mssv;
    if (nextRole !== existing.role || nextMssv !== existing.mssv) {
      d.prepare('UPDATE users SET role = ?, mssv = ? WHERE id = ?').run(nextRole, nextMssv, existing.id);
      existing.role = nextRole;
      existing.mssv = nextMssv;
    }
    return toPublicUser(existing);
  }

  const id = randomUUID();
  const name = inferDisplayName(email, input.name);
  const role = requestedRole ?? defaultRole;
  const createdAt = new Date().toISOString();
  d.prepare(
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)',
  ).run(id, email, name, role, provider, mssv, createdAt);

  return { id, email, name, role, provider, mssv, createdAt };
}

export function createNotification(input: {
  userId: string;
  title: string;
  body: string;
  href: string;
  kind?: string;
}): UserNotification {
  const d = usersDb();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const kind = input.kind || 'course_ready';
  d.prepare(
    'INSERT INTO notifications (id, user_id, title, body, href, kind, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
  ).run(id, input.userId, input.title, input.body, input.href, kind, createdAt);
  return {
    id,
    userId: input.userId,
    title: input.title,
    body: input.body,
    href: input.href,
    kind,
    read: false,
    createdAt,
  };
}

export function listNotificationsFor(userId: string | null, teacherAccess: boolean): UserNotification[] {
  const d = usersDb();
  const targets: string[] = [];
  if (userId) targets.push(userId);
  if (teacherAccess) targets.push('teacher:broadcast');
  if (!targets.length) return [];

  const placeholders = targets.map(() => '?').join(', ');
  const rows = d
    .prepare(
      `SELECT id, user_id, title, body, href, kind, read, created_at
       FROM notifications
       WHERE user_id IN (${placeholders})
       ORDER BY created_at DESC
       LIMIT 30`,
    )
    .all(...targets) as Array<{
    id: string;
    user_id: string;
    title: string;
    body: string;
    href: string;
    kind: string;
    read: number;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    title: r.title,
    body: r.body,
    href: r.href,
    kind: r.kind,
    read: Boolean(r.read),
    createdAt: r.created_at,
  }));
}

export function markNotificationsRead(
  userId: string | null,
  teacherAccess: boolean,
  notificationId?: string,
) {
  const d = usersDb();
  const targets: string[] = [];
  if (userId) targets.push(userId);
  if (teacherAccess) targets.push('teacher:broadcast');
  if (!targets.length) return;

  const placeholders = targets.map(() => '?').join(', ');
  if (notificationId) {
    d.prepare(
      `UPDATE notifications SET read = 1 WHERE id = ? AND user_id IN (${placeholders})`,
    ).run(notificationId, ...targets);
  } else {
    d.prepare(`UPDATE notifications SET read = 1 WHERE user_id IN (${placeholders})`).run(
      ...targets,
    );
  }
}
