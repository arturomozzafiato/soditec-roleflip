'use client';
import Link from 'next/link';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, BookOpenCheck, Eye, EyeOff, GraduationCap, KeyRound, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, json, message } from './api';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import type { PublicUser } from '@/lib/users';

export default function Login({
  demoEnabled = false,
  loggedInStudent = null,
}: {
  demoEnabled?: boolean;
  loggedInStudent?: PublicUser | null;
}) {
  const [error, setError] = useState(''),
    [showCode, setShowCode] = useState(false),
    [busy, setBusy] = useState<'demo' | 'code' | 'logout' | null>(null);
  const router = useRouter();
  const pathname = usePathname() || '/teacher';
  const nextQuery = encodeURIComponent(pathname.startsWith('/teacher') ? pathname : '/teacher');

  async function enter(code?: string) {
    setBusy(code === undefined ? 'demo' : 'code');
    setError('');
    try {
      if (code === undefined) await api('/api/teacher/demo', { method: 'POST' });
      else await api('/api/teacher/auth', json('POST', { code }));
      window.dispatchEvent(new CustomEvent('rf-auth-change'));
      router.refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function switchAccount() {
    setBusy('logout');
    await Promise.all([
      fetch('/api/auth/logout', { method: 'POST' }),
      fetch('/api/teacher/auth', { method: 'DELETE' }),
      fetch('/api/admin/auth', { method: 'DELETE' }),
    ]);
    window.location.assign(`/login?next=${nextQuery}`);
  }

  if (loggedInStudent) {
    return (
      <main className="shell" style={{ maxWidth: 620, paddingTop: 48 }}>
        <section className="panel" style={{ display: 'grid', gap: 14, padding: 28 }}>
          <span
            className="sd-chip amber"
            style={{ width: 'fit-content', fontWeight: 700, padding: '5px 12px' }}
          >
            <ShieldAlert size={15} /> Giới hạn phân quyền truy cập (403)
          </span>
          <h1 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#0b3b66' }}>
            Tài khoản Sinh viên không có quyền truy cập Phòng Giảng viên
          </h1>
          <p className="muted" style={{ lineHeight: 1.6 }}>
            Bạn đang đăng nhập dưới tư cách Sinh viên <strong>{loggedInStudent.name}</strong> (
            {loggedInStudent.email}). Khu vực Quản trị học liệu &amp; Báo cáo lớp học chỉ dành cho
            Giảng viên được cấp quyền.
          </p>
          <div className="actions" style={{ marginTop: 6 }}>
            <Link href="/courses?enrolled=1" className="btn primary">
              <ArrowLeft size={15} /> Về Khoá học của tôi
            </Link>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => void switchAccount()}
            >
              <LogOut size={15} /> Đăng xuất để đổi sang tài khoản Giảng viên
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="shell studio-login">
      <section className="studio-login-cover">
        <span className="studio-kicker">
          <GraduationCap size={17} /> RoleFlip Studio
        </span>
        <h1>
          Phòng
          <br />
          giảng viên
        </h1>
        <p>
          Tải đề cương PDF để AI tự tạo khoá học bảng trắng có minh hoạ, quản lý lớp trên Studio và xem
          báo cáo chi tiết từng sinh viên.
        </p>
        <div className="login-lesson">
          <BookOpenCheck size={26} />
          <span>
            Xác thực Cán bộ Giảng viên
            <small>Hỗ trợ tài khoản Giảng viên @hust.edu.vn hoặc Mã giảng viên</small>
          </span>
        </div>
      </section>
      <section className="studio-login-form">
        <span className="stat-icon moss">
          <KeyRound size={22} />
        </span>
        <h2>{demoEnabled ? 'Mở phòng giảng viên' : 'Đăng nhập phòng giảng viên'}</h2>

        <GlassButton
          asChild
          size="lg"
          material="tinted"
          icon={<ShieldCheck />}
          iconPosition="start"
          className="w-full bg-[#0b3b66] text-white"
        >
          <Link href={`/login?next=${nextQuery}`}>Đăng nhập tài khoản Giảng viên</Link>
        </GlassButton>

        {demoEnabled && (
          <>
            <p>Hoặc mở nhanh phòng demo để thử tạo khoá học AI, chỉnh sửa câu hỏi và xem báo cáo.</p>
            <GlassButton
              size="lg"
              material="tinted"
              icon={<ArrowRight />}
              className="w-full bg-[#0b3b66]/[0.09] !text-[#0b3b66]"
              disabled={busy !== null}
              onClick={() => void enter()}
            >
              {busy === 'demo' ? 'Đang mở…' : 'Vào phòng demo'}
            </GlassButton>
          </>
        )}

        <div className="sd-auth-divider" style={{ margin: '10px 0' }}>
          <span>hoặc dùng mã truy cập</span>
        </div>

        <form
          className="fields"
          onSubmit={(e) => {
            e.preventDefault();
            const code = new FormData(e.currentTarget).get('code');
            if (typeof code === 'string') void enter(code);
          }}
        >
          <label className="field">
            Mã giảng viên hoặc Mã Admin
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <input
                name="code"
                type={showCode ? 'text' : 'password'}
                required
                autoComplete="current-password"
                placeholder="Nhập mã truy cập"
                style={{ width: '100%', paddingRight: 38 }}
              />
              <button
                type="button"
                aria-label={showCode ? 'Ẩn mã truy cập' : 'Hiện mã truy cập'}
                onClick={() => setShowCode((v) => !v)}
                style={{
                  position: 'absolute',
                  right: 8,
                  background: 'transparent',
                  border: 'none',
                  color: '#64748b',
                  display: 'inline-flex',
                  padding: 4,
                }}
              >
                {showCode ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          <GlassButton
            type="submit"
            size="lg"
            material="tinted"
            className="w-full bg-[#0b3b66]/[0.09] !text-[#0b3b66]"
            disabled={busy !== null}
          >
            {busy === 'code' ? 'Đang mở…' : 'Mở bằng mã truy cập'}
          </GlassButton>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
