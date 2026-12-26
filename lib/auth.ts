import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { restoreDatabaseFromR2IfNeeded } from './db-cloud-sync';
import {
  DEFAULT_VOICE_STUDIO_ID,
  findAdminVoiceProfileByEmail,
  isFeinVoiceId,
  type FeinVoiceId,
} from './fein-voice-profiles';
import { AppError, secret } from './store';
import { getUserById, isUserSessionCurrent, type PublicUser } from './users';

function equal(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
function sign(value: string) {
  const key = process.env.ROLEFLIP_COOKIE_SECRET?.trim() || secret('cookie-key');
  return createHmac('sha256', key).update(value).digest('base64url');
}
async function readGrant(name: string) {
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
  return { id, deadline: Number(deadline) };
}
async function read(name: string) {
  return (await readGrant(name))?.id ?? null;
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

const USER_SESSION_DAYS = 30;

export async function grantUserSession(user: PublicUser) {
  await grant('rf_user', user.id, USER_SESSION_DAYS);
  const adminProfile = findAdminVoiceProfileByEmail(user.email);
  if (user.role === 'admin' || adminProfile) {
    await grant('rf_admin', 'admin', 30);
    await grant('rf_admin_profile', adminProfile?.id || DEFAULT_VOICE_STUDIO_ID, 30);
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
  store.delete('rf_admin_profile');
}

export const currentUser = cache(async (): Promise<PublicUser | null> => {
  await restoreDatabaseFromR2IfNeeded();
  const session = await readGrant('rf_user');
  if (!session) return null;
  if (!isUserSessionCurrent(session.id, session.deadline - USER_SESSION_DAYS * 86_400_000)) return null;
  return getUserById(session.id);
});

export async function lmsStudentIdentity(): Promise<string> {
  const user = await currentUser();
  if (user?.mssv) return user.mssv;
  if (user) return user.email;
  const guest = await read('rf_learner');
  return guest ? `guest:${guest.slice(0, 12)}` : '';
}

/**
 * Identity for anything that writes to a course. Guests are refused: the server used to store them as
 * `guest:…` students that no one could sign in to. Lecturers using only an access code keep a preview identity.
 */
export async function requireLmsStudentIdentity(): Promise<string> {
  const user = await currentUser();
  if (user?.mssv) return user.mssv;
  if (user) return user.email;
  if (!(await isTeacher())) throw new AppError('Vui lòng đăng nhập để tiếp tục.', 401);
  const learner = await ensureLearner();
  if (learner.startsWith('user:')) return learner;
  return `guest:${learner.slice(0, 12)}`;
}

// SHA-256 digests of the 4 individual Admin Studio codes (minh, linh, hoang, vy)
const ADMIN_PROFILE_CODE_SHA256: ReadonlyArray<{ profileId: FeinVoiceId; sha256: string }> = [
  {
    profileId: 'minh',
    sha256: '98873a0823c4354fbcbe052666d3dfd9bc07e1fc24b511e59d1d73bcfeaac2ac',
  },
  {
    profileId: 'linh',
    sha256: '43b5c970dd8c1f66df15055af8ff87ccb22eedb895c2c8e9a6dc988a0996b160',
  },
  {
    profileId: 'hoang',
    sha256: '145ba6bc7d25dabc7ad3c295b6fdb744b38aeec5ea2d3f374d6c5d956145a219',
  },
  {
    profileId: 'vy',
    sha256: '7f76872f2b77628183905f6bd50a1e5eff3dbd8bf67191b6c566c9955ab0a861',
  },
];

export function matchAdminProfileByCode(rawCode: string): FeinVoiceId | null {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  const envCode = process.env.ROLEFLIP_ADMIN_CODE?.trim();
  if (envCode && equal(trimmed, envCode)) {
    return 'minh';
  }
  const digest = createHash('sha256').update(trimmed).digest('hex');
  for (const entry of ADMIN_PROFILE_CODE_SHA256) {
    if (equal(digest, entry.sha256)) {
      return entry.profileId;
    }
  }
  return null;
}

export async function adminLogin(code: string): Promise<FeinVoiceId> {
  const profileId = matchAdminProfileByCode(code);
  if (!profileId) {
    throw new AppError('Mã Admin chưa chính xác.', 403);
  }
  await grant('rf_admin', 'admin', 30);
  await grant('rf_admin_profile', profileId, 30);
  await grant('rf_teacher', 'teacher', 30);
  return profileId;
}

export async function adminLogout() {
  const store = await cookies();
  store.delete('rf_admin');
  store.delete('rf_admin_profile');
}

export async function currentAdminProfileId(): Promise<FeinVoiceId | null> {
  const cookieProfile = await read('rf_admin_profile');
  if (cookieProfile && isFeinVoiceId(cookieProfile)) {
    return cookieProfile;
  }
  const user = await currentUser();
  if (user) {
    const byEmail = findAdminVoiceProfileByEmail(user.email);
    if (byEmail) return byEmail.id;
    if (user.role === 'admin') return DEFAULT_VOICE_STUDIO_ID;
  }
  if ((await read('rf_admin')) === 'admin') {
    return DEFAULT_VOICE_STUDIO_ID;
  }
  return null;
}

export async function isAdmin() {
  if ((await read('rf_admin')) === 'admin') return true;
  const user = await currentUser();
  if (!user) return false;
  return user.role === 'admin' || Boolean(findAdminVoiceProfileByEmail(user.email));
}

export async function requireAdmin() {
  if (!(await isAdmin())) {
    throw new AppError('Chỉ Admin mới có quyền thu âm và quản trị Phòng thu giọng AI.', 403);
  }
}

export async function teacherLogin(code: string) {
  const trimmed = code.trim();
  const adminProfile = matchAdminProfileByCode(trimmed);
  if (adminProfile) {
    await grant('rf_admin', 'admin', 30);
    await grant('rf_admin_profile', adminProfile, 30);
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
  store.delete('rf_admin_profile');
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
export async function requireAuthenticatedPage(nextPath: string): Promise<void> {
  const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
  if (!user && !teacher) {
    const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
    redirect('/login?next=' + encodeURIComponent(safeNext));
  }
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
