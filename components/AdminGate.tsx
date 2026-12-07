'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { api, json, message } from './api';

export default function AdminGate() {
  const router = useRouter();
  const [code, setCode] = useState('');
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
        maxWidth: 460,
        margin: '32px auto',
        padding: 28,
        display: 'grid',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="stat-icon moss">
          <KeyRound size={20} />
        </span>
        <div>
          <h2 style={{ fontSize: '1.18rem', fontWeight: 700, margin: 0 }}>Xác thực Admin</h2>
          <span className="fine">Chỉ Admin mới có quyền thu âm tại Phòng thu giọng AI</span>
        </div>
      </div>

      <form className="fields" onSubmit={(e) => void unlock(e)}>
        <label className="field">
          Mã Admin
          <input
            type="password"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Nhập mã Admin…"
            autoComplete="current-password"
            autoFocus
            required
          />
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
