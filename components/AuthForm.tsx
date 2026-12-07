'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Mail,
  Settings2,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { api, json, message } from './api';
import { SoDiTECxRoleFlipBrand } from './RoleFlipLogo';
import type { PublicUser } from '@/lib/users';

interface OAuthProviderStatus {
  googleRedirectReady: boolean;
  googlePopupReady: boolean;
  googleClientId: string | null;
  firebaseGoogleReady?: boolean;
  firebaseConfig?: {
    apiKey: string;
    authDomain: string;
    projectId: string;
  } | null;
  hustRedirectReady: boolean;
  microsoftClientId: string | null;
  microsoftTenantId: string;
  canConfigureInUi: boolean;
  callbackUrls: {
    origin: string;
    google: string;
    hust: string;
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            ux_mode?: 'popup' | 'redirect';
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue';
              size?: 'large' | 'medium';
              width?: number;
              text?: 'continue_with' | 'signin_with';
              locale?: string;
              shape?: 'pill' | 'rectangular';
            },
          ) => void;
          prompt: () => void;
        };
      };
    };
  }
}

function previewMssv(email: string): string | null {
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return null;
  const full = local.match(/(20\d{6,7})/);
  if (full) return full[1];
  if (domain === 'sis.hust.edu.vn') {
    const short = local.match(/(\d{2})(\d{4,5})$/);
    if (short) return `20${short[1]}${short[2]}`;
  }
  return null;
}

export default function AuthForm({ defaultRedirect = '/' }: { defaultRedirect?: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || defaultRedirect;
  const queryError = searchParams.get('error') || '';
  const initialSetup = searchParams.get('setup');

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [setupFlow, setSetupFlow] = useState<'none' | 'google' | 'hust'>(
    initialSetup === 'google' || initialSetup === 'hust' ? initialSetup : 'none',
  );
  const [providerStatus, setProviderStatus] = useState<OAuthProviderStatus | null>(null);

  // Email/Password state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'student' | 'teacher'>('student');
  const [mssv, setMssv] = useState('');
  const [teacherCode, setTeacherCode] = useState('');
  const [adminCodeInput, setAdminCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(queryError);
  const [notice, setNotice] = useState('');
  const [copiedUri, setCopiedUri] = useState('');

  // Live OAuth setup form inputs (localhost / admin)
  const [cfgGoogleId, setCfgGoogleId] = useState('');
  const [cfgGoogleSecret, setCfgGoogleSecret] = useState('');
  const [cfgMsId, setCfgMsId] = useState('');
  const [cfgMsSecret, setCfgMsSecret] = useState('');
  const [cfgMsTenant, setCfgMsTenant] = useState('organizations');

  const gsiButtonRef = useRef<HTMLDivElement | null>(null);

  const finishSignIn = useCallback(
    (user: PublicUser) => {
      window.dispatchEvent(new CustomEvent('rf-auth-change', { detail: { user } }));
      const rawNext = searchParams.get('next');
      const destination =
        rawNext && !(rawNext.startsWith('/teacher') && user.role !== 'teacher')
          ? rawNext
          : user.role === 'teacher'
            ? '/teacher'
            : defaultRedirect;
      router.push(destination);
      router.refresh();
    },
    [defaultRedirect, router, searchParams],
  );

  useEffect(() => {
    if (queryError) setError(queryError);
  }, [queryError]);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/providers', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: OAuthProviderStatus | null) => {
        if (!active || !data) return;
        setProviderStatus(data);
        if (data.googleClientId) setCfgGoogleId(data.googleClientId);
        if (data.microsoftClientId) setCfgMsId(data.microsoftClientId);
        if (data.microsoftTenantId) setCfgMsTenant(data.microsoftTenantId);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Support Client-ID-only Google Identity Services (when GOOGLE_CLIENT_ID is set without GOOGLE_CLIENT_SECRET)
  useEffect(() => {
    if (
      !providerStatus?.googlePopupReady ||
      providerStatus.googleRedirectReady ||
      !providerStatus.googleClientId ||
      setupFlow !== 'none'
    ) {
      return;
    }

    const clientId = providerStatus.googleClientId;
    const initGsi = () => {
      if (!window.google?.accounts?.id || !gsiButtonRef.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        callback: async (resp) => {
          if (!resp.credential) return;
          setBusy(true);
          setError('');
          try {
            const { user } = await api<{ user: PublicUser }>(
              '/api/auth/oauth',
              json('POST', { provider: 'gmail', idToken: resp.credential }),
            );
            finishSignIn(user);
          } catch (err) {
            setError(message(err));
          } finally {
            setBusy(false);
          }
        },
      });
      gsiButtonRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(gsiButtonRef.current, {
        theme: 'outline',
        size: 'large',
        width: 380,
        text: 'continue_with',
        locale: 'vi',
        shape: 'rectangular',
      });
    };

    if (window.google?.accounts?.id) {
      initGsi();
      return;
    }
    const existing = document.getElementById('google-gsi-client') as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', initGsi);
      return () => existing.removeEventListener('load', initGsi);
    }
    const script = document.createElement('script');
    script.id = 'google-gsi-client';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = initGsi;
    document.head.appendChild(script);
  }, [finishSignIn, providerStatus, setupFlow]);

  async function signInViaFirebasePopup(kind: 'google' | 'microsoft') {
    const fbCfg = providerStatus?.firebaseConfig;
    if (!fbCfg) return false;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const appModUrl = 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
      const authModUrl = 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
      // Dynamic runtime ESM import from Google gstatic CDN (zero bundle bloat)
      const importRuntime = new Function('u', 'return import(u)') as (u: string) => Promise<Record<string, unknown>>;
      const appMod = await importRuntime(appModUrl);
      const authMod = await importRuntime(authModUrl);
      const getApps = appMod.getApps as () => unknown[];
      const initializeApp = appMod.initializeApp as (c: unknown) => unknown;
      const getApp = appMod.getApp as () => unknown;
      const app = getApps().length ? getApp() : initializeApp(fbCfg);
      const getAuth = authMod.getAuth as (a: unknown) => unknown;
      const signInWithPopup = authMod.signInWithPopup as (
        a: unknown,
        p: unknown,
      ) => Promise<{ user: { getIdToken: () => Promise<string> } }>;

      let provider: { setCustomParameters?: (p: Record<string, string>) => void };
      if (kind === 'google') {
        const GoogleAuthProvider = authMod.GoogleAuthProvider as new () => {
          setCustomParameters: (p: Record<string, string>) => void;
        };
        provider = new GoogleAuthProvider();
        provider.setCustomParameters?.({ prompt: 'select_account' });
      } else {
        const OAuthProvider = authMod.OAuthProvider as new (id: string) => {
          setCustomParameters: (p: Record<string, string>) => void;
        };
        provider = new OAuthProvider('microsoft.com');
        provider.setCustomParameters?.({
          prompt: 'select_account',
          domain_hint: 'sis.hust.edu.vn',
        });
      }

      const auth = getAuth(app);
      const cred = await signInWithPopup(auth, provider);
      const firebaseIdToken = await cred.user.getIdToken();
      const { user } = await api<{ user: PublicUser }>(
        '/api/auth/oauth',
        json('POST', {
          provider: kind === 'google' ? 'firebase_google' : 'firebase_hust',
          firebaseIdToken,
        }),
      );
      finishSignIn(user);
      return true;
    } catch (err) {
      const errCode = (err as { code?: string })?.code || '';
      if (errCode === 'auth/popup-closed-by-user' || errCode === 'auth/cancelled-popup-request') {
        setError('Bạn đã đóng cửa sổ xác thực trước khi hoàn tất.');
      } else if (errCode === 'auth/operation-not-allowed' && kind === 'microsoft') {
        if (providerStatus?.canConfigureInUi) setSetupFlow('hust');
        else setError('Cổng Microsoft 365 chưa được bật trong cấu hình dự án.');
      } else {
        setError(message(err));
      }
      return true;
    } finally {
      setBusy(false);
    }
  }

  function startGoogleRealSso() {
    setError('');
    setNotice('');
    if (providerStatus?.googleRedirectReady) {
      setBusy(true);
      const target =
        '/api/auth/google' +
        (nextPath && nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '');
      window.location.assign(target);
      return;
    }
    if (providerStatus?.firebaseGoogleReady) {
      void signInViaFirebasePopup('google');
      return;
    }
    if (providerStatus?.googlePopupReady && window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
      return;
    }
    if (providerStatus?.canConfigureInUi) {
      setSetupFlow('google');
    } else {
      setError(
        'Quản trị viên chưa khai báo GOOGLE_CLIENT_ID trên máy chủ. Vui lòng đăng nhập bằng Email & Mật khẩu.',
      );
    }
  }

  function startHustRealSso(domainHint: 'sis.hust.edu.vn' | 'hust.edu.vn' = 'sis.hust.edu.vn') {
    setError('');
    setNotice('');
    if (providerStatus?.hustRedirectReady) {
      setBusy(true);
      const params = new URLSearchParams();
      if (nextPath && nextPath !== '/') params.set('next', nextPath);
      params.set('hint', domainHint);
      window.location.assign(`/api/auth/hust?${params.toString()}`);
      return;
    }
    if (providerStatus?.canConfigureInUi) {
      setSetupFlow('hust');
    } else {
      setError(
        'Quản trị viên chưa khai báo MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET cho cổng SSO Bách khoa.',
      );
    }
  }

  async function saveOAuthConfigAndLaunch(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (setupFlow === 'google') {
      if (!cfgGoogleId.trim()) {
        setError('Vui lòng dán Google Client ID (ví dụ: xxx.apps.googleusercontent.com).');
        return;
      }
      setBusy(true);
      try {
        const updated = await api<OAuthProviderStatus>(
          '/api/auth/providers',
          json('POST', {
            googleClientId: cfgGoogleId.trim(),
            googleClientSecret: cfgGoogleSecret.trim(),
          }),
        );
        setProviderStatus((prev) => (prev ? { ...prev, ...updated } : updated));
        if (updated.googleRedirectReady) {
          const target =
            '/api/auth/google' +
            (nextPath && nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '');
          window.location.assign(target);
          return;
        }
        setSetupFlow('none');
        setNotice(
          'Đã lưu Google Client ID! Hãy bấm nút đăng nhập Google vừa hiển thị bên dưới để chọn tài khoản Gmail thật của bạn.',
        );
      } catch (err) {
        setError(message(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (setupFlow === 'hust') {
      if (!cfgMsId.trim() || !cfgMsSecret.trim()) {
        setError(
          'Vui lòng nhập đầy đủ Application (client) ID và Client Secret từ Microsoft Entra / Azure Portal.',
        );
        return;
      }
      setBusy(true);
      try {
        const updated = await api<OAuthProviderStatus>(
          '/api/auth/providers',
          json('POST', {
            microsoftClientId: cfgMsId.trim(),
            microsoftClientSecret: cfgMsSecret.trim(),
            microsoftTenantId: cfgMsTenant.trim() || 'organizations',
          }),
        );
        setProviderStatus((prev) => (prev ? { ...prev, ...updated } : updated));
        if (updated.hustRedirectReady) {
          const params = new URLSearchParams();
          if (nextPath && nextPath !== '/') params.set('next', nextPath);
          window.location.assign(`/api/auth/hust?${params.toString()}`);
          return;
        }
      } catch (err) {
        setError(message(err));
      } finally {
        setBusy(false);
      }
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'login') {
        const { user } = await api<{ user: PublicUser }>(
          '/api/auth/login',
          json('POST', { email, password }),
        );
        finishSignIn(user);
      } else {
        const { user } = await api<{ user: PublicUser }>(
          '/api/auth/register',
          json(
            'POST',
            role === 'teacher'
              ? { email, password, name, role: 'teacher', teacherCode }
              : { email, password, name, role: 'student', mssv },
          ),
        );
        finishSignIn(user);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  function copyCallbackUrl(uri: string) {
    void navigator.clipboard?.writeText(uri);
    setCopiedUri(uri);
    setTimeout(() => setCopiedUri(''), 2000);
  }

  const detectedMssv = previewMssv(email);
  const googleCallbackUri =
    providerStatus?.callbackUrls.google || 'http://127.0.0.1:3167/api/auth/google/callback';
  const hustCallbackUri =
    providerStatus?.callbackUrls.hust || 'http://127.0.0.1:3167/api/auth/hust/callback';

  return (
    <div className="sd-auth-shell">
      <div className="sd-auth-card">
        <div className="sd-auth-head">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <SoDiTECxRoleFlipBrand height={26} compact />
            {providerStatus?.canConfigureInUi && setupFlow === 'none' && (
              <button
                type="button"
                className="btn small"
                onClick={() => setSetupFlow('google')}
                title="Cấu hình Client ID cho Google Gmail & Microsoft 365 Bách khoa"
                style={{ fontSize: '0.75rem', padding: '4px 10px' }}
              >
                <Settings2 size={13} /> Kết nối OAuth
              </button>
            )}
          </div>
          <h1>{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h1>
          <p>Sử dụng Google, Microsoft 365 Bách khoa hoặc Email.</p>
        </div>

        <div className="sd-auth-segment" role="tablist" aria-label="Chế độ tài khoản">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login' && setupFlow === 'none'}
            className={mode === 'login' && setupFlow === 'none' ? 'active' : ''}
            onClick={() => {
              setMode('login');
              setSetupFlow('none');
              setError('');
            }}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register' && setupFlow === 'none'}
            className={mode === 'register' && setupFlow === 'none' ? 'active' : ''}
            onClick={() => {
              setMode('register');
              setSetupFlow('none');
              setError('');
            }}
          >
            Tạo tài khoản
          </button>
        </div>

        {setupFlow === 'none' ? (
          <>
            {notice && <p className="notice">{notice}</p>}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <div className="sd-sso-stack">
              <button
                type="button"
                className="sd-sso-btn"
                disabled={busy}
                onClick={() => startHustRealSso('sis.hust.edu.vn')}
              >
                <span className="sd-sso-badge hust" aria-hidden="true">
                  BK
                </span>
                <span>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    SSO Đại học Bách khoa Hà Nội
                    <span
                      className={
                        'badge ' + (providerStatus?.hustRedirectReady ? 'green' : 'amber')
                      }
                      style={{ fontSize: '0.68rem', padding: '1px 7px' }}
                    >
                      {providerStatus?.hustRedirectReady ? 'Microsoft 365 Live' : 'Cần Client ID'}
                    </span>
                  </strong>
                  <small>Xác thực Microsoft 365 thật (@sis.hust.edu.vn · @hust.edu.vn)</small>
                </span>
                <ArrowRight size={15} />
              </button>

              {providerStatus?.googlePopupReady && !providerStatus.googleRedirectReady ? (
                <div
                  ref={gsiButtonRef}
                  style={{ display: 'flex', justifyContent: 'center', minHeight: 44 }}
                />
              ) : (
                <button
                  type="button"
                  className="sd-sso-btn"
                  disabled={busy}
                  onClick={startGoogleRealSso}
                >
                  <span className="sd-sso-badge gmail" aria-hidden="true">
                    G
                  </span>
                  <span>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      Tiếp tục với Google (Gmail thật)
                      <span
                        className={
                          'badge ' +
                          (providerStatus?.googleRedirectReady ||
                          providerStatus?.firebaseGoogleReady ||
                          providerStatus?.googlePopupReady
                            ? 'green'
                            : 'amber')
                        }
                        style={{ fontSize: '0.68rem', padding: '1px 7px' }}
                      >
                        {providerStatus?.googleRedirectReady ||
                        providerStatus?.firebaseGoogleReady ||
                        providerStatus?.googlePopupReady
                          ? 'Google OAuth Live'
                          : 'Cần Client ID'}
                      </span>
                    </strong>
                    <small>Chuyển tới trang chọn tài khoản thật của Google (accounts.google.com)</small>
                  </span>
                  <ArrowRight size={15} />
                </button>
              )}
            </div>

            <div className="sd-auth-divider">
              <span>hoặc dùng email &amp; mật khẩu</span>
            </div>

            <form className="fields" onSubmit={handleEmailSubmit}>
              {mode === 'register' && (
                <label className="field">
                  Họ và tên
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ví dụ: Nguyễn Minh Anh"
                    required
                    autoComplete="name"
                  />
                </label>
              )}

              <label className="field">
                Email
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ban@sis.hust.edu.vn hoặc ban@gmail.com"
                  required
                  autoComplete="email"
                />
              </label>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label htmlFor="sd-auth-password">Mật khẩu</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      className="sd-text-action"
                      onClick={() => setForgotOpen((v) => !v)}
                    >
                      Quên mật khẩu?
                    </button>
                  )}
                </div>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    id="sd-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Tối thiểu 8 ký tự' : 'Nhập mật khẩu'}
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    style={{ paddingRight: 40 }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    onClick={() => setShowPassword((s) => !s)}
                    style={{
                      position: 'absolute',
                      right: 10,
                      border: 0,
                      background: 'transparent',
                      color: '#64748b',
                      padding: 4,
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {mode === 'register' && password.length > 0 && password.length < 8 && (
                  <small style={{ color: '#b45309' }}>
                    Cần thêm {8 - password.length} ký tự nữa (tối thiểu 8 ký tự).
                  </small>
                )}
              </div>

              {forgotOpen && mode === 'login' && (
                <div className="notice" style={{ fontSize: '0.82rem' }}>
                  Bạn có thể đăng nhập trực tiếp qua <strong>Google (Gmail)</strong> hoặc{' '}
                  <strong>SSO Microsoft 365 Bách khoa</strong> ở trên mà không cần mật khẩu riêng của hệ thống.
                </div>
              )}

              {mode === 'register' && (
                <div className="field-pair">
                  <label className="field">
                    Loại tài khoản
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'student' | 'teacher')}
                    >
                      <option value="student">Sinh viên / Học viên</option>
                      <option value="teacher">Giảng viên (mã xác thực)</option>
                    </select>
                  </label>

                  {role === 'student' ? (
                    <label className="field">
                      Mã số SV (tuỳ chọn)
                      <input
                        value={mssv}
                        onChange={(e) => setMssv(e.target.value)}
                        placeholder={detectedMssv || 'VD: 202614819'}
                      />
                    </label>
                  ) : (
                    <label className="field">
                      Mã xác thực Giảng viên
                      <input
                        type="password"
                        value={teacherCode}
                        onChange={(e) => setTeacherCode(e.target.value)}
                        placeholder="Nhập mã giảng viên"
                        required
                      />
                    </label>
                  )}
                </div>
              )}

              <button type="submit" className="btn primary full" disabled={busy}>
                {mode === 'login' ? (
                  <>
                    <Mail size={16} />
                    {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
                  </>
                ) : (
                  <>
                    <UserPlus size={16} />
                    {busy ? 'Đang tạo tài khoản…' : 'Tạo tài khoản'}
                  </>
                )}
              </button>
            </form>

            {mode === 'login' && (
              <div className="sd-auth-quick">
                <span>Điền nhanh tài khoản mật khẩu nội bộ:</span>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('minh.tn2614819@sis.hust.edu.vn');
                      setPassword('Hust@2026');
                    }}
                  >
                    SV mẫu (Mật khẩu)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('giangvien@hust.edu.vn');
                      setPassword('Hust@2026');
                    }}
                  >
                    GV mẫu (Mật khẩu)
                  </button>
                </div>
              </div>
            )}

            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, color: '#0b3b66' }}>
                Đăng nhập quyền Admin (Phòng thu giọng AI)
              </summary>
              <form
                onSubmit={async (ev) => {
                  ev.preventDefault();
                  if (!adminCodeInput.trim() || busy) return;
                  setBusy(true);
                  setError('');
                  try {
                    await api('/api/admin/auth', json('POST', { code: adminCodeInput.trim() }));
                    window.dispatchEvent(new CustomEvent('rf-auth-change'));
                    const dest = nextPath && nextPath !== '/' ? nextPath : '/teacher/voice-studio';
                    router.push(dest);
                    router.refresh();
                  } catch (err) {
                    setError(message(err));
                  } finally {
                    setBusy(false);
                  }
                }}
                style={{ display: 'flex', gap: 8, marginTop: 8 }}
              >
                <input
                  type="password"
                  value={adminCodeInput}
                  onChange={(e) => setAdminCodeInput(e.target.value)}
                  placeholder="Nhập mã Admin…"
                  className="text-input"
                  style={{ flex: 1 }}
                />
                <button type="submit" className="btn primary small" disabled={busy || !adminCodeInput.trim()}>
                  Vào Admin
                </button>
              </form>
            </details>
          </>
        ) : (
          <form className="fields" onSubmit={saveOAuthConfigAndLaunch} noValidate>
            <div className="tabs" style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              <button
                type="button"
                className="tab"
                aria-pressed={setupFlow === 'google'}
                onClick={() => {
                  setSetupFlow('google');
                  setError('');
                }}
              >
                Google OAuth (Gmail)
              </button>
              <button
                type="button"
                className="tab"
                aria-pressed={setupFlow === 'hust'}
                onClick={() => {
                  setSetupFlow('hust');
                  setError('');
                }}
              >
                Microsoft 365 (HUST)
              </button>
            </div>

            {setupFlow === 'google' ? (
              <>
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 14,
                    display: 'grid',
                    gap: 8,
                    fontSize: '0.82rem',
                  }}
                >
                  <strong style={{ color: '#0b3b66', fontSize: '0.88rem' }}>
                    Kết nối Google OAuth 2.0 thật (60 giây · miễn phí)
                  </strong>
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, color: '#334155' }}>
                    <li>
                      Mở{' '}
                      <a
                        href="https://console.cloud.google.com/apis/credentials"
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#1267d6', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        Google Cloud Console → Credentials <ExternalLink size={12} />
                      </a>{' '}
                      → <b>Create Credentials → OAuth client ID</b> (chọn <i>Web application</i>).
                    </li>
                    <li>
                      Trong <b>Authorized JavaScript origins</b> thêm{' '}
                      <code>{providerStatus?.callbackUrls.origin || 'http://127.0.0.1:3167'}</code>, và trong{' '}
                      <b>Authorized redirect URIs</b> dán đường dẫn bên dưới:
                    </li>
                  </ol>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      background: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: 10,
                      padding: '7px 10px',
                    }}
                  >
                    <code style={{ fontSize: '0.76rem', overflowWrap: 'anywhere', color: '#0f172a' }}>
                      {googleCallbackUri}
                    </code>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => copyCallbackUrl(googleCallbackUri)}
                    >
                      {copiedUri === googleCallbackUri ? <Check size={13} /> : <Copy size={13} />}
                      {copiedUri === googleCallbackUri ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                </div>

                <label className="field">
                  Google Client ID (bắt buộc)
                  <input
                    value={cfgGoogleId}
                    onChange={(e) => setCfgGoogleId(e.target.value)}
                    placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                    autoFocus
                  />
                </label>

                <label className="field">
                  Google Client Secret (khuyến nghị cho luồng Redirect PKCE; có thể để trống nếu dùng Popup)
                  <input
                    type="password"
                    value={cfgGoogleSecret}
                    onChange={(e) => setCfgGoogleSecret(e.target.value)}
                    placeholder="GOCSPX-..."
                  />
                </label>
              </>
            ) : (
              <>
                <div
                  style={{
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: 14,
                    padding: 14,
                    display: 'grid',
                    gap: 8,
                    fontSize: '0.82rem',
                  }}
                >
                  <strong style={{ color: '#0b3b66', fontSize: '0.88rem' }}>
                    Kết nối SSO Bách khoa thật qua Microsoft 365 / Entra ID
                  </strong>
                  <p className="fine" style={{ fontSize: '0.79rem' }}>
                    Email sinh viên (<code>@sis.hust.edu.vn</code>) và giảng viên (<code>@hust.edu.vn</code>) vận hành trên Microsoft 365. Đăng ký 1 App Multitenant miễn phí giúp xác thực tài khoản HUST thật + Microsoft Authenticator mà không cần xin quyền admin trường:
                  </p>
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 5, color: '#334155' }}>
                    <li>
                      Mở{' '}
                      <a
                        href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#1267d6', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        Microsoft Entra / Azure App Registrations <ExternalLink size={12} />
                      </a>{' '}
                      → <b>New registration</b> → chọn{' '}
                      <b>Accounts in any organizational directory (Multitenant)</b>.
                    </li>
                    <li>
                      Chọn nền tảng <b>Web</b> và dán <b>Redirect URI</b> bên dưới (sau đó tạo 1 mã trong mục <i>Certificates &amp; secrets</i>):
                    </li>
                  </ol>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      background: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: 10,
                      padding: '7px 10px',
                    }}
                  >
                    <code style={{ fontSize: '0.76rem', overflowWrap: 'anywhere', color: '#0f172a' }}>
                      {hustCallbackUri}
                    </code>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => copyCallbackUrl(hustCallbackUri)}
                    >
                      {copiedUri === hustCallbackUri ? <Check size={13} /> : <Copy size={13} />}
                      {copiedUri === hustCallbackUri ? 'Đã chép' : 'Chép'}
                    </button>
                  </div>
                </div>

                <label className="field">
                  Microsoft Application (client) ID
                  <input
                    value={cfgMsId}
                    onChange={(e) => setCfgMsId(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    autoFocus
                  />
                </label>

                <label className="field">
                  Microsoft Client Secret (Value)
                  <input
                    type="password"
                    value={cfgMsSecret}
                    onChange={(e) => setCfgMsSecret(e.target.value)}
                    placeholder="Nhập giá trị Value của Client Secret..."
                  />
                </label>

                <label className="field">
                  Tenant ID (mặc định &quot;organizations&quot; cho mọi tài khoản trường học/tổ chức)
                  <input
                    value={cfgMsTenant}
                    onChange={(e) => setCfgMsTenant(e.target.value)}
                    placeholder="organizations"
                  />
                </label>
              </>
            )}

            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="btn primary full" disabled={busy}>
              <ShieldCheck size={16} />
              {busy
                ? 'Đang lưu & chuyển hướng…'
                : setupFlow === 'google'
                  ? 'Lưu vào .env.local & Đăng nhập Google thật'
                  : 'Lưu vào .env.local & Đăng nhập Microsoft HUST thật'}
            </button>

            <button
              type="button"
              className="btn full"
              disabled={busy}
              onClick={() => {
                setSetupFlow('none');
                setError('');
              }}
            >
              Quay lại màn hình đăng nhập
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
