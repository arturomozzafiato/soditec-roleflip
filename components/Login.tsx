'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, BookOpenCheck, GraduationCap, KeyRound, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, json, message } from './api';
import type { PublicUser } from '@/lib/users';

export default function Login({
  demoEnabled = false,
  loggedInStudent = null,
}: {
  demoEnabled?: boolean;
  loggedInStudent?: PublicUser | null;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState<'demo' | 'code' | 'logout' | null>(null);
  const router = useRouter();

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
    ]);
    window.location.assign('/login?next=/teacher');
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

        <Link
          href="/login?next=/teacher"
          className="btn primary full"
          style={{ textDecoration: 'none' }}
        >
          <ShieldCheck size={16} /> Đăng nhập tài khoản Giảng viên
        </Link>

        {demoEnabled && (
          <>
            <p>Hoặc mở nhanh phòng demo để thử tạo khoá học AI, chỉnh sửa câu hỏi và xem báo cáo.</p>
            <button
              className="btn full"
              disabled={busy !== null}
              onClick={() => void enter()}
            >
              {busy === 'demo' ? 'Đang mở…' : 'Vào phòng demo'} <ArrowRight size={16} />
            </button>
          </>
        )}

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
            <input
              name="code"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Nhập mã truy cập"
            />
          </label>
          <button className={'btn full ' + (!demoEnabled ? 'primary' : '')} disabled={busy !== null}>
            {busy === 'code' ? 'Đang mở…' : 'Mở phòng giảng viên'}
          </button>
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
