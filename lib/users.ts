import { createHash, randomBytes, randomUUID, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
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
  email_verified: number;
};

let usersInitializedDb: ReturnType<typeof db> | undefined;

const scryptAsync = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

/** Off the main thread, so a class signing in at once does not freeze every other request. */
async function hashPassword(password: string, salt: string) {
  return (await scryptAsync(password, salt, 64)).toString('base64url');
}

const SAMPLE_SALT = 'roleflip-hust-seed-salt';

/**
 * The sample lecturer's password is in the public source code. A database that was once filled with sample data
 * must not keep that way in on a real server.
 */
export function disableSampleAccounts(d: ReturnType<typeof db>): void {
  d.prepare(
    'UPDATE users SET password_hash = NULL, salt = NULL, sessions_valid_from = ? WHERE salt = ?',
  ).run(Date.now(), SAMPLE_SALT);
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
    CREATE TABLE IF NOT EXISTS notification_reads (
      notification_id TEXT NOT NULL,
      reader TEXT NOT NULL,
      PRIMARY KEY(notification_id, reader)
    );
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
  if (!columns.some((c) => c.name === 'email_verified')) {
    d.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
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
  if (!shouldSeedDemoUsers) disableSampleAccounts(d);
  if (shouldSeedDemoUsers) {
    const seedSalt = SAMPLE_SALT;
    const seedHash = scryptSync('Hust@2026', seedSalt, 64).toString('base64url');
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
  // Anyone can open lan20231234@gmail.com, so only the university mailbox says who holds a student ID.
  if (!local || domain !== 'sis.hust.edu.vn') return null;
  const fullMatch = local.match(/(20\d{6,7})/);
  if (fullMatch) return fullMatch[1];
  const shortMatch = local.match(/(\d{2})(\d{4,5})$/);
  return shortMatch ? `20${shortMatch[1]}${shortMatch[2]}` : null;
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

/** Course records use the student ID, or the email address when there is none. */
export function getUserByStudentId(studentId: string): PublicUser | null {
  const row = usersDb()
    .prepare('SELECT * FROM users WHERE mssv = ? OR email = ? LIMIT 1')
    .get(studentId, studentId.toLowerCase()) as UserRow | undefined;
  return row ? toPublicUser(row) : null;
}

/**
 * Call when Google or Microsoft has just confirmed who owns the mailbox. Registering with a password never
 * proved that, so whoever typed this address first loses the password and every open session.
 */
function claimVerifiedAccount(d: ReturnType<typeof db>, row: UserRow): void {
  if (row.email_verified) return;
  if (row.password_hash) {
    d.prepare(
      'UPDATE users SET email_verified = 1, password_hash = NULL, salt = NULL, sessions_valid_from = ? WHERE id = ?',
    ).run(Date.now(), row.id);
    d.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.id);
    row.password_hash = null;
    row.salt = null;
  } else {
    d.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(row.id);
  }
  row.email_verified = 1;
}

/** The mailbox owner keeps the student ID; an account that only typed it in gives it up. */
function takeVerifiedMssv(d: ReturnType<typeof db>, email: string): string | null {
  const mssv = extractHustMssv(email);
  if (!mssv) return null;
  const holders = d.prepare('SELECT id, email, email_verified FROM users WHERE mssv = ? AND email <> ?').all(mssv, email) as Array<{
    id: string;
    email: string;
    email_verified: number;
  }>;
  if (holders.some((h) => h.email_verified && extractHustMssv(h.email) === mssv)) return null;
  for (const holder of holders) d.prepare('UPDATE users SET mssv = NULL WHERE id = ?').run(holder.id);
  return mssv;
}

export async function registerUser(input: {
  email: unknown;
  password: unknown;
  name: unknown;
  role?: unknown;
  mssv?: unknown;
}): Promise<PublicUser> {
  const email = normalizeEmail(input.email);
  const password = String(input.password || '');
  if (password.length < 8 || password.length > 128) {
    throw new AppError('Mật khẩu cần có từ 8 đến 128 ký tự.', 400);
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
  const salt = randomBytes(16).toString('base64url');
  const passwordHash = await hashPassword(password, salt);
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

export async function resetPasswordWithToken(tokenInput: unknown, passwordInput: unknown): Promise<void> {
  const password = String(passwordInput || '');
  if (password.length < 8 || password.length > 128) {
    throw new AppError('Mật khẩu cần có từ 8 đến 128 ký tự.', 400);
  }
  const salt = randomBytes(16).toString('base64url');
  const passwordHash = await hashPassword(password, salt);
  const d = usersDb();
  const row = d
    .prepare('DELETE FROM password_resets WHERE token_hash = ? RETURNING user_id, expires_at')
    .get(resetTokenHash(String(tokenInput || ''))) as { user_id: string; expires_at: number } | undefined;
  if (!row || row.expires_at < Date.now()) {
    throw new AppError('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.', 400);
  }
  // The token arrived by email, so its holder owns the mailbox.
  d.prepare(
    'UPDATE users SET password_hash = ?, salt = ?, sessions_valid_from = ?, email_verified = 1 WHERE id = ?',
  ).run(passwordHash, salt, Date.now(), row.user_id);
}

/** False for sessions opened before the last password reset. */
export function isUserSessionCurrent(userId: string, issuedAt: number): boolean {
  const row = usersDb().prepare('SELECT sessions_valid_from FROM users WHERE id = ?').get(userId) as
    | { sessions_valid_from: number }
    | undefined;
  return Boolean(row && issuedAt >= row.sessions_valid_from);
}

export async function loginWithPassword(emailInput: unknown, passwordInput: unknown): Promise<PublicUser> {
  const email = normalizeEmail(emailInput);
  const password = String(passwordInput || '').slice(0, 1024);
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
  const actual = Buffer.from(await hashPassword(password, row.salt));
  const expected = Buffer.from(row.password_hash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new AppError('Email hoặc mật khẩu chưa đúng.', 401);
  }
  return toPublicUser(row);
}

/** Only for an address that Google has already verified. See lib/oauth.ts. */
export async function loginWithGmail(input: {
  email?: unknown;
  name?: unknown;
  role?: unknown;
}): Promise<PublicUser> {
  const email = normalizeEmail(input.email);
  if (!email.endsWith('@gmail.com') && !email.endsWith('@googlemail.com')) {
    throw new AppError('Đăng nhập Gmail chỉ chấp nhận địa chỉ @gmail.com.', 400);
  }
  return loginWithVerifiedGoogleEmail({ ...input, email });
}

/** Gmail or a Google Workspace address on any domain, already verified by Google. */
export function loginWithVerifiedGoogleEmail(input: { email: unknown; name?: unknown; role?: unknown }): PublicUser {
  const email = normalizeEmail(input.email);
  const matchedAdmin = findAdminVoiceProfileByEmail(email);
  const d = usersDb();
  const existing = d.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (existing) {
    claimVerifiedAccount(d, existing);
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
  const name = inferDisplayName(email, input.name || matchedAdmin?.fullName);
  const role: UserRole = matchedAdmin ? 'admin' : input.role === 'teacher' ? 'teacher' : 'student';
  const createdAt = new Date().toISOString();
  d.prepare(
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at, email_verified) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, 1)',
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
  const requestedRole: UserRole | undefined =
    input.role === 'teacher' ? 'teacher' : input.role === 'student' ? 'student' : undefined;
  const defaultRole: UserRole = isSis ? 'student' : 'teacher';

  const d = usersDb();
  const existing = d.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  const mssv = takeVerifiedMssv(d, email);
  if (existing) {
    claimVerifiedAccount(d, existing);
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
    'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at, email_verified) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, 1)',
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

const BROADCAST = 'teacher:broadcast';

/** Lecturers who signed in with the shared code have no account, so they share one read mark. */
function notificationReader(userId: string | null): string {
  return userId ?? 'teacher:shared';
}

export function listNotificationsFor(userId: string | null, teacherAccess: boolean): UserNotification[] {
  const d = usersDb();
  const targets: string[] = [];
  if (userId) targets.push(userId);
  if (teacherAccess) targets.push(BROADCAST);
  if (!targets.length) return [];

  const placeholders = targets.map(() => '?').join(', ');
  const rows = d
    .prepare(
      `SELECT id, user_id, title, body, href, kind, created_at,
         read OR EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = notifications.id AND r.reader = ?) AS read
       FROM notifications
       WHERE user_id IN (${placeholders})
       ORDER BY created_at DESC
       LIMIT 30`,
    )
    .all(notificationReader(userId), ...targets) as Array<{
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
  const only = notificationId ?? null;
  if (userId) {
    d.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0 AND id = COALESCE(?, id)').run(userId, only);
  }
  if (teacherAccess) {
    // One lecturer reading a shared notice must not hide it from the others.
    d.prepare(
      `INSERT OR IGNORE INTO notification_reads (notification_id, reader)
       SELECT id, ? FROM notifications WHERE user_id = ? AND id = COALESCE(?, id)`,
    ).run(notificationReader(userId), BROADCAST, only);
  }
}
