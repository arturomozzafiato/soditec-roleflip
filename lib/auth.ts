import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { restoreDatabaseFromR2IfNeeded } from './db-cloud-sync';
import { AppError, secret } from './store';
import { getUserById, type PublicUser } from './users';

function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function sign(value: string) {
  const key = process.env.ROLEFLIP_COOKIE_SECRET?.trim() || secret('cookie-key');
  return createHmac('sha256', key).update(value).digest('base64url');
}
async function read(name: string) {
  const raw = (await cookies()).get(name)?.value || '';
  const [id, deadline, mac] = raw.split('.');
  if (
    !id ||
    !deadline ||
    !mac ||
    Number(deadline) < Date.now() ||
    !equal(sign([name, id, deadline].join('.')), mac)
  )
    return null;
  return id;
}
async function grant(name: string, id: string, days: number) {
  const age = days * 86400,
    deadline = String(Date.now() + age * 1000);
  (await cookies()).set(name, [id, deadline, sign([name, id, deadline].join('.'))].join('.'), {
    path: '/',
    maxAge: age,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.ROLEFLIP_SECURE_COOKIES === '1',
  });
}

export async function grantUserSession(user: PublicUser) {
  await grant('rf_user', user.id, 30);
  if (user.role === 'admin') {
    await grant('rf_admin', 'admin', 30);
    await grant('rf_teacher', 'teacher', 30);
  } else if (user.role === 'teacher') {
    await grant('rf_teacher', 'teacher', 30);
  }
  import('./db-cloud-sync')
    .then((m) => m.scheduleDatabaseCloudSync())
    .catch(() => {});
}

export async function clearUserSession() {
  const store = await cookies();
  store.delete('rf_user');
  store.delete('rf_teacher');
  store.delete('rf_admin');
}

export async function currentUser(): Promise<PublicUser | null> {
  await restoreDatabaseFromR2IfNeeded();
  const userId = await read('rf_user');
  if (!userId) return null;
  return getUserById(userId);
}

export async function lmsStudentIdentity(): Promise<string> {
  const user = await currentUser();
  if (user?.mssv) return user.mssv;
  if (user) return user.email;
  const guest = await read('rf_learner');
  return guest ? `guest:${guest.slice(0, 12)}` : '';
}

export async function ensureLmsStudentIdentity(): Promise<string> {
  const user = await currentUser();
  if (user?.mssv) return user.mssv;
  if (user) return user.email;
  const learner = await ensureLearner();
  if (learner.startsWith('user:')) return learner;
  return `guest:${learner.slice(0, 12)}`;
}

const DEFAULT_ADMIN_CODE_SHA256 =
  '98873a0823c4354fbcbe052666d3dfd9bc07e1fc24b511e59d1d73bcfeaac2ac';

function matchesAdminCode(rawCode: string): boolean {
  const trimmed = rawCode.trim();
  if (!trimmed) return false;
  const envCode = process.env.ROLEFLIP_ADMIN_CODE?.trim();
  if (envCode) {
    return equal(trimmed, envCode);
  }
  const digest = createHash('sha256').update(trimmed).digest('hex');
  return equal(digest, DEFAULT_ADMIN_CODE_SHA256);
}

export async function adminLogin(code: string) {
  if (!matchesAdminCode(code)) {
    throw new AppError('Mã Admin chưa chính xác.', 403);
  }
  await grant('rf_admin', 'admin', 30);
  await grant('rf_teacher', 'teacher', 30);
}

export async function adminLogout() {
  const store = await cookies();
  store.delete('rf_admin');
}

export async function isAdmin() {
  if ((await read('rf_admin')) === 'admin') return true;
  const user = await currentUser();
  return user?.role === 'admin';
}

export async function requireAdmin() {
  if (!(await isAdmin())) {
    throw new AppError('Chỉ Admin mới có quyền thu âm và quản trị Phòng thu giọng AI.', 403);
  }
}

export async function teacherLogin(code: string) {
  const trimmed = code.trim();
  if (matchesAdminCode(trimmed)) {
    await grant('rf_admin', 'admin', 30);
    await grant('rf_teacher', 'teacher', 30);
    return;
  }
  if (!equal(trimmed, process.env.ROLEFLIP_TEACHER_CODE || secret('teacher-code')))
    throw new AppError('Mã giảng viên hoặc mã Admin chưa đúng.', 403);
  await grant('rf_teacher', 'teacher', 7);
}
export async function teacherLogout() {
  const store = await cookies();
  store.delete('rf_teacher');
  store.delete('rf_admin');
}
export async function isTeacher() {
  if (await isAdmin()) return true;
  if ((await read('rf_teacher')) === 'teacher') return true;
  const user = await currentUser();
  return user?.role === 'teacher' || user?.role === 'admin';
}
export async function requireTeacher() {
  if (!(await isTeacher()))
    throw new AppError('Vui lòng đăng nhập tài khoản giảng viên hoặc nhập mã truy cập.', 403);
}
export async function learnerIdentity() {
  const user = await currentUser();
  if (user) return `user:${user.id}`;
  return read('rf_learner');
}
export async function ensureLearner() {
  const existing = await learnerIdentity();
  if (existing) return existing;
  const id = randomUUID();
  await grant('rf_learner', id, 180);
  return id;
}
export async function requireLearner() {
  const owner = await learnerIdentity();
  if (!owner) throw new AppError('Hãy mở bài học trong trình duyệt đã bắt đầu lượt học này.', 403);
  return owner;
}
