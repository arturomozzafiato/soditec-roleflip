'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, ClipboardCheck, GraduationCap, LogOut, Sparkles, User } from 'lucide-react';
import FeinCaterpillar from './FeinCaterpillar';
import { SoDiTECxRoleFlipBrand } from './RoleFlipLogo';
import { useFeinGpuWakeState } from '@/lib/use-fein-gpu-wake';
import type { PublicUser, UserNotification } from '@/lib/users';

function formatUserPill(fullName: string): { initial: string; shortLabel: string } {
  const stripped = fullName
    .replace(/^(PGS\.?\s*TS\.?|GS\.?\s*TS\.?|PGS\.?|GS\.?|TS\.?|ThS\.?|CN\.?|KS\.?)\s+/iu, '')
    .trim();
  const base = stripped || fullName.trim();
  const words = base.split(/\s+/).filter(Boolean);
  const initial = (words[words.length - 1]?.charAt(0) || base.charAt(0) || 'U').toUpperCase();
  const prefixMatch = fullName.match(/^(PGS\.?\s*TS\.?|GS\.?\s*TS\.?|PGS\.?|GS\.?|TS\.?|ThS\.?)/iu);
  const tail = words.slice(-2).join(' ');
  const shortLabel = prefixMatch ? `${prefixMatch[0]} ${tail}` : tail;
  return { initial, shortLabel };
}

export default function Header({
  demo = false,
  initialUser = null,
  initialTeacher = false,
}: {
  demo?: boolean;
  initialUser?: PublicUser | null;
  initialTeacher?: boolean;
}) {
  const path = usePathname();
  const router = useRouter();
  const { powerState, wakeProgress } = useFeinGpuWakeState();
  const headerFeinMood =
    powerState === 'waking' ? 'waking' : powerState === 'sleeping' ? 'sleeping' : 'idle';
  const isCourses = path.startsWith('/courses') || path.startsWith('/learn');
  const isMyReports = path.startsWith('/my-reports');
  const isTeacherArea = path.startsWith('/teacher');
  const isHome = !isCourses && !isMyReports && !isTeacherArea && !path.startsWith('/login');

  const [user, setUser] = useState<PublicUser | null>(initialUser);
  const [teacherAccess, setTeacherAccess] = useState(initialTeacher);
  const [adminAccess, setAdminAccess] = useState(false);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [openMenu, setOpenMenu] = useState<'none' | 'bell' | 'user'>('none');
  const popRef = useRef<HTMLDivElement>(null);

  const refreshState = useCallback(async () => {
    try {
      const meRes = await fetch('/api/auth/me', { cache: 'no-store' });
      if (meRes.ok) {
        const me = (await meRes.json()) as {
          user: PublicUser | null;
          isTeacher: boolean;
          isAdmin?: boolean;
        };
        setUser(me.user);
        setTeacherAccess(me.isTeacher);
        setAdminAccess(Boolean(me.isAdmin));
        if (me.user || me.isTeacher) {
          const notifRes = await fetch('/api/notifications', { cache: 'no-store' });
          if (notifRes.ok) {
            const notif = (await notifRes.json()) as {
              notifications: UserNotification[];
              unreadCount: number;
            };
            setNotifications(notif.notifications);
            setUnreadCount(notif.unreadCount);
          }
        } else {
          setNotifications([]);
          setUnreadCount(0);
        }
      }
    } catch {
      // Non-blocking background sync.
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [path, refreshState]);

  useEffect(() => {
    const onAuthChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ user?: PublicUser | null }>).detail;
      if (detail && 'user' in detail) {
        setUser(detail.user ?? null);
      }
      void refreshState();
    };
    window.addEventListener('rf-auth-change', onAuthChange);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && (user || teacherAccess)) {
        void refreshState();
      }
    }, 8000);
    return () => {
      window.removeEventListener('rf-auth-change', onAuthChange);
      clearInterval(interval);
    };
  }, [refreshState, user, teacherAccess]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpenMenu('none');
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu('none');
    };
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function markAllRead() {
    const res = await fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = (await res.json()) as { notifications: UserNotification[]; unreadCount: number };
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    }
  }

  async function openNotification(n: UserNotification) {
    setOpenMenu('none');
    if (!n.read) {
      void fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: n.id }),
      }).then(() => refreshState());
    }
    router.push(n.href);
  }

  async function handleLogout() {
    setOpenMenu('none');
    await Promise.all([
      fetch('/api/auth/logout', { method: 'POST' }),
      fetch('/api/teacher/auth', { method: 'DELETE' }),
      fetch('/api/admin/auth', { method: 'DELETE' }),
    ]);
    setAdminAccess(false);
    setUser(null);
    setTeacherAccess(false);
    setNotifications([]);
    setUnreadCount(0);
    window.location.assign('/');
  }

  const providerLabel =
    user?.provider === 'hust_sso'
      ? 'SSO @hust.edu.vn'
      : user?.provider === 'sis_sso'
        ? 'SSO @sis.hust.edu.vn'
        : user?.provider === 'gmail'
          ? 'Gmail'
          : 'Tài khoản';

  return (
    <header className="sd-header" data-demo={demo ? '1' : undefined}>
      <div className="sd-navwrap">
        <Link className="sd-brand" href="/" aria-label="SoDiTEC × RoleFlip – Trang chủ">
          <SoDiTECxRoleFlipBrand height={28} />
        </Link>

        <nav className="sd-role-nav" aria-label="Điều hướng chính">
          <Link
            className={isHome ? 'active' : ''}
            aria-current={isHome ? 'page' : undefined}
            href="/"
          >
            Trang chủ
          </Link>
          <Link
            className={isCourses ? 'active' : ''}
            aria-current={isCourses ? 'page' : undefined}
            href="/courses"
          >
            Khoá học
          </Link>
          <Link
            className={isMyReports ? 'active sd-nav-reports' : 'sd-nav-reports'}
            aria-current={isMyReports ? 'page' : undefined}
            href="/my-reports"
          >
            Báo cáo
          </Link>
          <Link
            className={isTeacherArea ? 'active' : ''}
            aria-current={isTeacherArea ? 'page' : undefined}
            href="/teacher"
          >
            Giảng viên
          </Link>
        </nav>

        <div className="sd-header-actions" ref={popRef}>
          <button
            type="button"
            className="sd-signin-pill"
            style={{
              background: 'rgba(219, 234, 254, 0.72)',
              color: '#0b3b66',
              borderColor: 'rgba(11, 59, 102, 0.22)',
              fontWeight: 600,
              paddingLeft: 6,
            }}
            onClick={() => window.dispatchEvent(new CustomEvent('rf-open-fein'))}
            aria-label="Trò chuyện ngay với Sâu Fein"
          >
            <FeinCaterpillar size={26} mood={headerFeinMood} wakeProgress={wakeProgress} />
            <span className="sd-signin-label">
              {headerFeinMood === 'waking' ? 'Đang thức…' : 'Fein'}
            </span>
          </button>

          <div className="sd-pop-wrap">
            <button
              type="button"
              className="sd-icon-pill"
              aria-label="Thông báo"
              onClick={() => setOpenMenu((m) => (m === 'bell' ? 'none' : 'bell'))}
            >
              <Bell size={16} />
              {unreadCount > 0 && <span className="sd-notif-badge">{unreadCount}</span>}
            </button>

            {openMenu === 'bell' && (
              <div className="sd-popover sd-notif-popover" role="dialog" aria-label="Thông báo">
                <div className="sd-popover-head">
                  <strong>Thông báo</strong>
                  {unreadCount > 0 && (
                    <button type="button" className="sd-text-action" onClick={markAllRead}>
                      <Check size={13} /> Đã đọc hết
                    </button>
                  )}
                </div>
                {!(user || teacherAccess) ? (
                  <div className="sd-popover-empty" style={{ display: 'grid', gap: 10 }}>
                    <span>Đăng nhập để xem thông báo học tập.</span>
                    <Link
                      href="/login"
                      className="sd-btn-primary"
                      style={{ width: 'fit-content' }}
                      onClick={() => setOpenMenu('none')}
                    >
                      Đăng nhập nhận thông báo
                    </Link>
                  </div>
                ) : notifications.length === 0 ? (
                  <p className="sd-popover-empty">
                    Chưa có thông báo mới. Khi khoá học AI tạo xong video hoặc có báo cáo mới, bạn sẽ nhận thông báo tại đây.
                  </p>
                ) : (
                  <div className="sd-notif-list">
                    {notifications.map((n) => (
                      <button
                        type="button"
                        key={n.id}
                        className={'sd-notif-item' + (!n.read ? ' unread' : '')}
                        onClick={() => void openNotification(n)}
                      >
                        <span className="sd-notif-icon">
                          <Sparkles size={14} />
                        </span>
                        <span>
                          <strong>{n.title}</strong>
                          <small>{n.body}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {user ? (() => {
            const { initial, shortLabel } = formatUserPill(user.name);
            return (
              <div className="sd-pop-wrap">
                <button
                  type="button"
                  className="sd-user-pill"
                  onClick={() => setOpenMenu((m) => (m === 'user' ? 'none' : 'user'))}
                >
                  <span className="sd-avatar">{initial}</span>
                  <span className="sd-user-name">{shortLabel}</span>
                </button>

              {openMenu === 'user' && (
                <div className="sd-popover sd-user-popover" role="dialog" aria-label="Tài khoản">
                  <div className="sd-user-summary">
                    <strong>{user.name}</strong>
                    <span>{user.email}</span>
                    <div className="sd-user-tags">
                      <span className="badge">{providerLabel}</span>
                      {user.mssv && <span className="badge">MSSV {user.mssv}</span>}
                      <span className="badge green">
                        {adminAccess || user.role === 'admin'
                          ? 'Admin'
                          : user.role === 'teacher'
                            ? 'Giảng viên'
                            : 'Sinh viên'}
                      </span>
                    </div>
                  </div>
                  <div className="sd-popover-links">
                    <Link href="/courses?enrolled=1" onClick={() => setOpenMenu('none')}>
                      <GraduationCap size={15} /> Khoá học của tôi
                    </Link>
                    <Link href="/my-reports" onClick={() => setOpenMenu('none')}>
                      <ClipboardCheck size={15} /> Báo cáo cá nhân của tôi
                    </Link>
                    {(user.role === 'teacher' || teacherAccess) && (
                      <Link href="/teacher/ai-course" onClick={() => setOpenMenu('none')}>
                        <Sparkles size={15} /> Tạo khoá học từ Syllabus PDF
                      </Link>
                    )}
                    <button type="button" onClick={() => void handleLogout()}>
                      <LogOut size={15} /> Đăng xuất
                    </button>
                  </div>
                </div>
                )}
              </div>
            );
          })() : teacherAccess ? (
            <button
              type="button"
              className="sd-signin-pill"
              onClick={() => void handleLogout()}
              aria-label="Thoát chế độ giảng viên"
            >
              <LogOut size={14} />
              <span className="sd-signin-label">{adminAccess ? 'Admin · Thoát' : 'Giảng viên · Thoát'}</span>
            </button>
          ) : (
            <Link href="/login" className="sd-signin-pill" aria-label="Đăng nhập">
              <User size={14} />
              <span className="sd-signin-label">Đăng nhập</span>
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
