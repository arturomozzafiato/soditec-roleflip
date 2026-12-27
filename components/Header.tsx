'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ClipboardCheck,
  GraduationCap,
  LogOut,
  MessageSquareText,
  Presentation,
  Sparkles,
  User,
  UsersRound,
} from 'lucide-react';
import { RoleFlipLockup } from './RoleFlipLogo';
import { GlassButton } from '@/components/liquid-glass/glass-button';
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

const notificationIcons: Record<string, typeof Bell> = {
  course_ready: GraduationCap,
  student_report: UsersRound,
  personal_report_ready: ClipboardCheck,
  teacher_review: MessageSquareText,
};

function timeAgo(iso: string) {
  const minutes = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} giờ trước`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))} ngày trước`;
  return new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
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
  const isCourses = path.startsWith('/courses') || path.startsWith('/learn') || path === '/demo';
  const isMyReports = path.startsWith('/my-reports');
  const isTeacherArea = path.startsWith('/teacher');
  const isHome = path === '/';
  const isLogin = path.startsWith('/login');
  // Signing in leads back to the page it was started from.
  const loginHref = isHome || isLogin || path.startsWith('/reset-password') ? '/login' : '/login?next=' + encodeURIComponent(path);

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
    }, 45000);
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
      ? 'Tài khoản @hust.edu.vn'
      : user?.provider === 'sis_sso'
        ? 'Tài khoản @sis.hust.edu.vn'
        : user?.provider === 'gmail'
          ? 'Gmail'
          : 'Tài khoản';

  const navOptions = [
    { value: '/', label: 'Trang chủ' },
    { value: '/courses', label: 'Khoá học' },
    ...(!(teacherAccess || user?.role === 'teacher' || user?.role === 'admin')
      ? [{ value: '/my-reports', label: 'Báo cáo' }]
      : []),
    ...(!(user && user.role === 'student' && !teacherAccess)
      ? [{ value: '/teacher', label: 'Giảng viên' }]
      : []),
  ];
  const activeNavValue = isCourses
    ? '/courses'
    : isMyReports
      ? '/my-reports'
      : isTeacherArea
        ? '/teacher'
        : isHome
          ? '/'
          : null;

  return (
    <header className="sd-header" data-demo={demo ? '1' : undefined}>
      <div className="sd-navwrap">
        <Link className="sd-brand" href="/" aria-label="RoleFlip">
          <RoleFlipLockup height={28} />
        </Link>

        <nav aria-label="Điều hướng chính" className="sd-primary-nav">
          {navOptions.map(({ value, label }) => (
            <Link
              key={value}
              href={value}
              aria-current={activeNavValue === value ? (path === value ? 'page' : 'location') : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className="sd-header-actions gap-2" ref={popRef}>
          <div className="sd-pop-wrap">
            <GlassButton
              size="md"
              material="clear"
              className="w-10 !px-0 !text-[#0b3b66]"
              aria-label="Thông báo"
              aria-haspopup="dialog"
              aria-expanded={openMenu === 'bell'}
              onClick={() => setOpenMenu((m) => (m === 'bell' ? 'none' : 'bell'))}
            >
              <Bell />
            </GlassButton>
            {unreadCount > 0 && <span className="sd-notif-badge pointer-events-none">{unreadCount}</span>}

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
                    <span>Đăng nhập để xem thông báo của bạn.</span>
                    <Link
                      href={loginHref}
                      className="sd-btn-primary"
                      style={{ width: 'fit-content' }}
                      onClick={() => setOpenMenu('none')}
                    >
                      Đăng nhập
                    </Link>
                  </div>
                ) : notifications.length === 0 ? (
                  <p className="sd-popover-empty">
                    Chưa có thông báo nào.
                  </p>
                ) : (
                  <div className="sd-notif-list">
                    {notifications.map((n) => {
                      const NotificationIcon = notificationIcons[n.kind] ?? Bell;
                      return (
                      <button
                        type="button"
                        key={n.id}
                        className={'sd-notif-item' + (!n.read ? ' unread' : '')}
                        onClick={() => void openNotification(n)}
                      >
                        <span className="sd-notif-icon">
                          <NotificationIcon size={14} />
                        </span>
                        <span>
                          <strong>{n.title}</strong>
                          <small>{n.body}</small>
                          <time dateTime={n.createdAt}>{timeAgo(n.createdAt)}</time>
                        </span>
                      </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {user ? (() => {
            const { initial, shortLabel } = formatUserPill(user.name);
            return (
              <div className="sd-pop-wrap">
                <GlassButton
                  size="md"
                  material="clear"
                  className="pl-2 pr-3.5 !text-[#0b3b66]"
                  aria-haspopup="dialog"
                  aria-expanded={openMenu === 'user'}
                  onClick={() => setOpenMenu((m) => (m === 'user' ? 'none' : 'user'))}
                >
                  <span className="inline-flex items-center gap-2">
                    <span className="sd-avatar">{initial}</span>
                    <span className="sd-user-name">{shortLabel}</span>
                  </span>
                </GlassButton>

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
                    {(user.role === 'teacher' || teacherAccess) && (
                      <Link href="/teacher" onClick={() => setOpenMenu('none')}>
                        <Presentation size={15} /> Phòng giảng viên
                      </Link>
                    )}
                    <Link href="/courses?enrolled=1" onClick={() => setOpenMenu('none')}>
                      <GraduationCap size={15} /> Khoá học của tôi
                    </Link>
                    <Link href="/my-reports" onClick={() => setOpenMenu('none')}>
                      <ClipboardCheck size={15} /> Báo cáo của tôi
                    </Link>
                    {(user.role === 'teacher' || teacherAccess) && (
                      <Link href="/teacher/ai-course" onClick={() => setOpenMenu('none')}>
                        <Sparkles size={15} /> Tạo khoá học từ đề cương PDF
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
            <GlassButton
              size="md"
              material="clear"
              icon={<LogOut />}
              iconPosition="start"
              className="text-[#0b3b66]"
              onClick={() => void handleLogout()}
              aria-label="Thoát chế độ giảng viên"
            >
              {adminAccess ? 'Admin · Thoát' : 'Giảng viên · Thoát'}
            </GlassButton>
          ) : isLogin ? null : (
            <GlassButton
              asChild
              size="md"
              material="tinted"
              icon={<User />}
              iconPosition="start"
              className="bg-[#0b3b66] text-white"
              aria-label="Đăng nhập"
            >
              <Link href={loginHref}>Đăng nhập</Link>
            </GlassButton>
          )}
        </div>
      </div>
    </header>
  );
}
