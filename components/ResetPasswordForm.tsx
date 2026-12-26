'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { api, json, message } from './api';

export default function ResetPasswordForm() {
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.hash.slice(1)).get('token') || '');
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError('Mật khẩu cần có ít nhất 8 ký tự.');
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/reset', json('POST', { token, password }));
      window.history.replaceState(null, '', window.location.pathname);
      setDone(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sd-auth-shell sd-auth-ambient-login">
      <div className="sd-auth-card" style={{ padding: '22px 24px' }}>
        <div className="sd-auth-head" style={{ marginBottom: 14 }}>
          <h1 style={{ fontSize: '1.45rem' }}>Đặt lại mật khẩu</h1>
        </div>
        {done ? (
          <p className="notice" role="status">
            Đã đổi mật khẩu. <Link href="/login">Đăng nhập bằng mật khẩu mới</Link>
          </p>
        ) : token === '' ? (
          <p className="error" role="alert">
            Liên kết này thiếu mã xác thực. <Link href="/login">Quay lại đăng nhập</Link> và bấm “Quên mật khẩu?” để
            nhận liên kết mới.
          </p>
        ) : (
          <form className="fields" noValidate onSubmit={(e) => void submit(e)}>
            <div className="field">
              <label htmlFor="sd-reset-password">Mật khẩu mới</label>
              <input
                id="sd-reset-password"
                ref={inputRef}
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError('');
                }}
                placeholder="Tối thiểu 8 ký tự"
                autoComplete="new-password"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'sd-reset-error' : undefined}
              />
              {error && (
                <small id="sd-reset-error" className="sd-field-error" role="alert">
                  {error}
                </small>
              )}
            </div>
            <GlassButton
              type="submit"
              size="lg"
              material="tinted"
              className="w-full bg-[#0b3b66] text-white"
              disabled={busy || !token}
            >
              {busy ? 'Đang lưu…' : 'Lưu mật khẩu mới'}
            </GlassButton>
          </form>
        )}
      </div>
    </div>
  );
}
