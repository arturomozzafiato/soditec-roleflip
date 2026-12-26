'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, KeyRound, Loader2, Mic, ShieldCheck } from 'lucide-react';
import { FEIN_VOICE_PROFILES } from '@/lib/fein-voice-profiles';
import { api, json, message } from './api';

export default function AdminGate() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/auth', json('POST', { code: code.trim() }));
      window.dispatchEvent(new CustomEvent('rf-auth-change'));
      router.refresh();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel"
      style={{
        maxWidth: 540,
        margin: '32px auto',
        padding: 28,
        display: 'grid',
        gap: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="stat-icon moss">
          <KeyRound size={20} />
        </span>
        <div>
          <h2 style={{ fontSize: '1.18rem', fontWeight: 700, margin: 0 }}>
            Xác thực Admin · 4 Phòng thu Giọng Fein
          </h2>
          <span className="fine">
            Nhập mã Admin riêng của bạn (hoặc đăng nhập Gmail thành viên nhóm) để vào thẳng phòng thu cá nhân
          </span>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 8,
        }}
      >
        {FEIN_VOICE_PROFILES.map((p) => (
          <div
            key={p.id}
            style={{
              padding: '8px 11px',
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'grid',
              gap: 2,
            }}
          >
            <strong style={{ fontSize: '0.84rem', color: '#0b3b66', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Mic size={13} /> {p.fullName}
            </strong>
            <span style={{ fontSize: '0.73rem', color: '#64748b' }}>Phòng thu giọng · {p.id.toUpperCase()}</span>
          </div>
        ))}
      </div>

      <form className="fields" onSubmit={(e) => void unlock(e)}>
        <label className="field">
          Mã Admin cá nhân
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              type={showCode ? 'text' : 'password'}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Nhập mã Admin của bạn…"
              autoComplete="current-password"
              autoFocus
              required
              style={{ width: '100%', paddingRight: 38 }}
            />
            <button
              type="button"
              aria-label={showCode ? 'Ẩn mã Admin' : 'Hiện mã Admin'}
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

        {error && (
          <p className="error" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}

        <button type="submit" className="btn primary full" disabled={busy || !code.trim()}>
          {busy ? <Loader2 size={16} /> : <ShieldCheck size={16} />}
          {busy ? 'Đang xác thực…' : 'Mở Phòng thu giọng AI (Admin)'}
        </button>
      </form>
    </section>
  );
}
