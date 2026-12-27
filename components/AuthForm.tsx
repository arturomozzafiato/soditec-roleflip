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
  KeyRound,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { api, json, message } from './api';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { signInErrorMessage } from '@/lib/auth-errors';
import { validateAuthForm, type AuthField, type AuthFieldErrors } from '@/lib/auth-form';
import { safeNextPath } from '@/lib/next-path';
import type { PublicUser } from '@/lib/users';

import type { publicOAuthProviderStatus } from '@/lib/oauth';

type OAuthProviderStatus = ReturnType<typeof publicOAuthProviderStatus>;
type FirebaseConfig = NonNullable<OAuthProviderStatus['firebaseConfig']>;
type FirebasePopup = () => Promise<string>;

let firebaseModules: Promise<[Record<string, unknown>, Record<string, unknown>]> | undefined;

async function prepareFirebasePopup(config: FirebaseConfig): Promise<FirebasePopup> {
  const appUrl = 'https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js';
  const authUrl = 'https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js';
  firebaseModules ??= Promise.all([
    import(/* webpackIgnore: true */ appUrl),
    import(/* webpackIgnore: true */ authUrl),
  ]).catch((err) => {
    firebaseModules = undefined;
    throw err;
  });
  const [appModule, authModule] = await firebaseModules;
  const getApps = appModule.getApps as () => unknown[];
  const initializeApp = appModule.initializeApp as (cfg: FirebaseConfig) => unknown;
  const getApp = appModule.getApp as () => unknown;
  const getAuth = authModule.getAuth as (app: unknown) => unknown;
  const GoogleAuthProvider = authModule.GoogleAuthProvider as new () => {
    setCustomParameters: (params: Record<string, string>) => void;
  };
  const signInWithPopup = authModule.signInWithPopup as (
    auth: unknown,
    provider: InstanceType<typeof GoogleAuthProvider>,
  ) => Promise<{ user: { getIdToken: () => Promise<string> } }>;
  const auth = getAuth(getApps().length ? getApp() : initializeApp(config));
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return async () => {
    const { user } = await signInWithPopup(auth, provider);
    return user.getIdToken();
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

export default function AuthForm({
  defaultRedirect = '/',
  initialProviders,
  demoEnabled = false,
  resetByEmail = false,
}: {
  defaultRedirect?: string;
  initialProviders: OAuthProviderStatus;
  demoEnabled?: boolean;
  resetByEmail?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPath = safeNextPath(searchParams.get('next'));
  const nextPath = requestedPath ?? defaultRedirect;
  const queryError = signInErrorMessage(searchParams.get('error'));
  const initialSetup = searchParams.get('oauth_setup') === '1' ? searchParams.get('setup') : null;

  const [mode, setMode] = useState<'login' | 'register'>(
    searchParams.get('mode') === 'register' ? 'register' : 'login',
  );
  const [setupFlow, setSetupFlow] = useState<'none' | 'google' | 'hust'>(
    initialSetup === 'google' || initialSetup === 'hust' ? initialSetup : 'none',
  );
  const [providerStatus, setProviderStatus] = useState(initialProviders);
  const [firebasePopup, setFirebasePopup] = useState<FirebasePopup | null>(null);
  const [firebaseLoadFailed, setFirebaseLoadFailed] = useState(false);
  const [firebaseLoadAttempt, setFirebaseLoadAttempt] = useState(0);
  const useGsiButton = providerStatus.googlePopupReady && !providerStatus.googleRedirectReady;
  const firebaseConfig = providerStatus.googleRedirectReady || useGsiButton ? null : providerStatus.firebaseConfig;

  // Email/Password state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'student' | 'teacher'>('student');
  const [mssv, setMssv] = useState('');
  const [teacherCode, setTeacherCode] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(queryError);
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [notice, setNotice] = useState('');
  const [copiedUri, setCopiedUri] = useState('');

  // Live OAuth setup form inputs (localhost / admin)
  const [cfgGoogleId, setCfgGoogleId] = useState(initialProviders.googleClientId || '');
  const [cfgGoogleSecret, setCfgGoogleSecret] = useState('');
  const [cfgMsId, setCfgMsId] = useState(initialProviders.microsoftClientId || '');
  const [cfgMsSecret, setCfgMsSecret] = useState('');
  const [cfgMsTenant, setCfgMsTenant] = useState(initialProviders.microsoftTenantId);

  const gsiButtonRef = useRef<HTMLDivElement | null>(null);

  const finishSignIn = useCallback(
    (user: PublicUser) => {
      window.dispatchEvent(new CustomEvent('rf-auth-change', { detail: { user } }));
      // Lecturers and admins both work in /teacher. Same rule as destinationAfterSignIn() on the server.
      const isStudent = user.role === 'student';
      const mayOpen =
        requestedPath && requestedPath !== '/' && !(isStudent && requestedPath.startsWith('/teacher'));
      router.push(mayOpen ? requestedPath : isStudent ? defaultRedirect : '/teacher');
      router.refresh();
    },
    [defaultRedirect, requestedPath, router],
  );

  async function submitAccessCode(e: React.FormEvent) {
    e.preventDefault();
    if (!accessCode.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/api/teacher/auth', json('POST', { code: accessCode.trim() }));
      window.dispatchEvent(new CustomEvent('rf-auth-change'));
      router.push(requestedPath?.startsWith('/teacher') ? requestedPath : '/teacher');
      router.refresh();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (queryError) setError(queryError);
  }, [queryError]);

  useEffect(() => {
    if (!firebaseConfig) return;
    let active = true;
    prepareFirebasePopup(firebaseConfig).then(
      (popup) => { if (active) setFirebasePopup(() => popup); },
      () => { if (active) setFirebaseLoadFailed(true); },
    );
    return () => { active = false; };
  }, [firebaseConfig, firebaseLoadAttempt]);

  // Support Client-ID-only Google Identity Services (when GOOGLE_CLIENT_ID is set without GOOGLE_CLIENT_SECRET)
  useEffect(() => {
    if (
      !providerStatus.googlePopupReady ||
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
  }, [finishSignIn, mode, providerStatus, setupFlow]);

  async function signInViaFirebasePopup() {
    if (!firebasePopup) return;
    setBusy(true);
    try {
      const firebaseIdToken = await firebasePopup();
      const { user } = await api<{ user: PublicUser }>(
        '/api/auth/oauth',
        json('POST', { provider: 'firebase_google', firebaseIdToken }),
      );
      finishSignIn(user);
    } catch (err) {
      const errCode = (err as { code?: string })?.code;
      if (errCode === 'auth/popup-closed-by-user' || errCode === 'auth/cancelled-popup-request') {
        setError('Bạn đã đóng cửa sổ xác thực trước khi hoàn tất.');
      } else if (errCode === 'auth/popup-blocked') {
        setError('Trình duyệt đã chặn cửa sổ đăng nhập Google. Hãy cho phép cửa sổ bật lên và thử lại.');
      } else {
        setError(message(err));
      }
    } finally {
      setBusy(false);
    }
  }

  function startGoogleRealSso() {
    setError('');
    setNotice('');
    if (providerStatus.googleRedirectReady) {
      setBusy(true);
      const target =
        '/api/auth/google' +
        (nextPath && nextPath !== '/' ? `?next=${encodeURIComponent(nextPath)}` : '');
      window.location.assign(target);
    } else if (firebasePopup) {
      void signInViaFirebasePopup();
    } else if (firebaseLoadFailed) {
      setFirebaseLoadFailed(false);
      setFirebaseLoadAttempt((attempt) => attempt + 1);
    } else if (!firebaseConfig && providerStatus.canConfigureInUi) {
      setSetupFlow('google');
    } else if (!firebaseConfig) {
      setError('Đăng nhập Google hiện chưa kích hoạt. Bạn có thể dùng email và mật khẩu.');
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
        setFirebasePopup(null);
        setFirebaseLoadFailed(false);
        setProviderStatus(updated);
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
        setFirebasePopup(null);
        setFirebaseLoadFailed(false);
        setProviderStatus(updated);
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

  function submitEmailForm(e: React.FormEvent) {
    e.preventDefault();
    const errors = validateAuthForm(mode, { name, email, password, role, teacherCode });
    setFieldErrors(errors);
    const first = Object.keys(errors)[0];
    if (first) {
      setError('');
      document.getElementById(`sd-auth-${first}`)?.focus();
      return;
    }
    void handleEmailSubmit(e);
  }

  async function sendResetLink() {
    const problem = validateAuthForm('login', { name, email, password: '-', role, teacherCode }).email;
    if (problem) {
      setFieldErrors({ email: problem });
      document.getElementById('sd-auth-email')?.focus();
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api('/api/auth/forgot', json('POST', { email }));
      setForgotOpen(false);
      setNotice(
        `Nếu ${email.trim()} đã có tài khoản, liên kết đặt lại mật khẩu sẽ tới hộp thư trong vài phút. Hãy kiểm tra cả mục Thư rác.`,
      );
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const clearFieldError = (field: AuthField) =>
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  const invalidProps = (field: AuthField) => ({
    id: `sd-auth-${field}`,
    'aria-invalid': Boolean(fieldErrors[field]),
    'aria-describedby': fieldErrors[field] ? `sd-auth-${field}-error` : undefined,
  });
  const fieldError = (field: AuthField) =>
    fieldErrors[field] && (
      <small id={`sd-auth-${field}-error`} className="sd-field-error">
        {fieldErrors[field]}
      </small>
    );

  function copyCallbackUrl(uri: string) {
    void navigator.clipboard?.writeText(uri);
    setCopiedUri(uri);
    setTimeout(() => setCopiedUri(''), 2000);
  }

  const detectedMssv = previewMssv(email);
  const loadingGoogle = Boolean(firebaseConfig && !firebasePopup && !firebaseLoadFailed);
  const hustReady = providerStatus.hustRedirectReady;
  const googleCallbackUri =
    providerStatus?.callbackUrls.google || 'http://127.0.0.1:3167/api/auth/google/callback';
  const hustCallbackUri =
    providerStatus?.callbackUrls.hust || 'http://127.0.0.1:3167/api/auth/hust/callback';

  return (
    <div className={`sd-auth-shell ${mode === 'login' ? 'sd-auth-ambient-login' : 'sd-auth-ambient-register'}`}>
      <div className="sd-auth-card sd-reveal" style={{ padding: '22px 24px' }}>
        <div className="sd-auth-head" style={{ marginBottom: 14 }}>
          <h1 style={{ fontSize: '1.45rem' }}>{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</h1>
          <p style={{ fontSize: '0.86rem' }}>Học tập cùng trợ lý AI Fein trên RoleFlip.</p>
        </div>

        <div className="mb-3 flex justify-center">
          <GlassTabs<'login' | 'register'>
            aria-label="Chế độ tài khoản"
            size="lg"
            value={setupFlow === 'none' ? mode : null}
            onValueChange={(nextMode) => {
              setMode(nextMode);
              setSetupFlow('none');
              setError('');
              setFieldErrors({});
            }}
            options={[
              { value: 'login', label: 'Đăng nhập' },
              { value: 'register', label: 'Tạo tài khoản' },
            ]}
            className="w-full [&_[role=radio]]:flex-1 !bg-[#0b3b66]/[0.07]"
            highlightClassName="bg-white/95 shadow-sm"
          />
        </div>

        {setupFlow === 'none' ? (
          <div key={mode} className="sd-reveal" style={{ display: 'grid', gap: 12 }}>
            {notice && <p className="notice">{notice}</p>}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}

            <div
              className="sd-sso-stack"
              style={{
                display: 'grid',
                gridTemplateColumns: hustReady ? 'repeat(2, minmax(0, 1fr))' : '1fr',
                gap: 8,
              }}
            >
              {hustReady && (
                <button
                  type="button"
                  className="sd-sso-btn"
                  disabled={busy}
                  onClick={() => startHustRealSso('sis.hust.edu.vn')}
                  style={{ padding: '10px 12px', gap: 10 }}
                >
                  <span className="sd-sso-badge hust" aria-hidden="true">
                    BK
                  </span>
                  <span>
                    <strong style={{ fontSize: '0.84rem' }}>HUST SSO</strong>
                    <small style={{ fontSize: '0.73rem' }}>Microsoft 365</small>
                  </span>
                </button>
              )}

              {useGsiButton ? (
                <div
                  ref={gsiButtonRef}
                  style={{ display: 'flex', justifyContent: 'center', minHeight: 42 }}
                />
              ) : (
                <button
                  type="button"
                  className="sd-sso-btn"
                  disabled={busy || loadingGoogle}
                  aria-busy={loadingGoogle}
                  onClick={startGoogleRealSso}
                  style={{ padding: '10px 12px', gap: 10 }}
                >
                  <span className="sd-sso-badge gmail" aria-hidden="true">
                    <svg viewBox="0 0 48 48" width={18} height={18}>
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.77 24c0-1.6.27-3.14.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                  </span>
                  <span>
                    <strong style={{ fontSize: '0.84rem' }}>
                      {firebaseLoadFailed ? 'Thử tải lại đăng nhập Google' : 'Tiếp tục với Google'}
                    </strong>
                    <small style={{ fontSize: '0.73rem' }}>
                      {loadingGoogle ? 'Đang tải đăng nhập Google…' : 'Tài khoản Gmail'}
                    </small>
                  </span>
                  {!hustReady && <ArrowRight size={15} />}
                </button>
              )}
            </div>

            {firebaseLoadFailed && (
              <p className="error" role="alert">Chưa tải được dịch vụ đăng nhập Google.</p>
            )}

            <div className="sd-auth-divider" style={{ margin: '12px 0' }}>
              <span>hoặc dùng email &amp; mật khẩu</span>
            </div>

            <form
              className="fields"
              noValidate
              onSubmit={submitEmailForm}
            >
              {mode === 'register' && (
                <div className="field">
                  <label htmlFor="sd-auth-name">Họ và tên</label>
                  <input
                    {...invalidProps('name')}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      clearFieldError('name');
                    }}
                    placeholder="Ví dụ: Nguyễn Minh Anh"
                    required
                    autoComplete="name"
                  />
                  {fieldError('name')}
                </div>
              )}

              <div className="field">
                <label htmlFor="sd-auth-email">Email</label>
                <input
                  {...invalidProps('email')}
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                  }}
                  placeholder="ban@sis.hust.edu.vn"
                  required
                  autoComplete="email"
                />
                {fieldError('email')}
                {!fieldErrors.email && mode === 'register' && (
                  <small style={{ color: '#475c6e' }}>Nên dùng email trường để giảng viên nhận ra bạn.</small>
                )}
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label htmlFor="sd-auth-password">Mật khẩu</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      className="sd-text-action"
                      aria-expanded={forgotOpen}
                      onClick={() => setForgotOpen((v) => !v)}
                    >
                      Quên mật khẩu?
                    </button>
                  )}
                </div>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    {...invalidProps('password')}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      clearFieldError('password');
                    }}
                    placeholder={mode === 'register' ? 'Tối thiểu 8 ký tự' : 'Nhập mật khẩu'}
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    style={{ paddingRight: 48 }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                    onClick={() => setShowPassword((s) => !s)}
                    style={{
                      position: 'absolute',
                      right: 0,
                      width: 44,
                      height: 44,
                      border: 0,
                      background: 'transparent',
                      color: '#475c6e',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {fieldError('password')}
                {!fieldErrors.password && mode === 'register' && password.length > 0 && password.length < 8 && (
                  <small style={{ color: '#b45309' }}>
                    Cần thêm {8 - password.length} ký tự nữa (tối thiểu 8 ký tự).
                  </small>
                )}
              </div>

              {forgotOpen && mode === 'login' && (
                <div className="notice" style={{ fontSize: '0.82rem' }}>
                  Nếu bạn sử dụng tài khoản Gmail hoặc trường học, hãy bấm{' '}
                  <strong>Tiếp tục với Google</strong> ở trên để đăng nhập không cần mật khẩu.{' '}
                  {resetByEmail ? (
                    <>
                      Nếu dùng mật khẩu, hãy nhập email ở trên rồi{' '}
                      <button
                        type="button"
                        className="sd-text-action"
                        disabled={busy}
                        onClick={() => void sendResetLink()}
                      >
                        gửi liên kết đặt lại mật khẩu
                      </button>
                      .
                    </>
                  ) : (
                    'Với tài khoản nội bộ, vui lòng liên hệ giảng viên phụ trách để cấp lại mật khẩu.'
                  )}
                </div>
              )}

              {mode === 'register' && (
                <div className="field-pair">
                  <label className="field">
                    Loại tài khoản
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as 'student' | 'teacher')}
                      style={{ height: 42 }}
                    >
                      <option value="student">Sinh viên</option>
                      <option value="teacher">Giảng viên</option>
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
                    <div className="field">
                      <label htmlFor="sd-auth-teacherCode">Mã xác thực Giảng viên</label>
                      <input
                        {...invalidProps('teacherCode')}
                        type="password"
                        value={teacherCode}
                        onChange={(e) => {
                          setTeacherCode(e.target.value);
                          clearFieldError('teacherCode');
                        }}
                        placeholder="Nhập mã giảng viên"
                        required
                      />
                      {fieldError('teacherCode')}
                    </div>
                  )}
                </div>
              )}

              <GlassButton
                type="submit"
                size="lg"
                material="tinted"
                className="w-full bg-[#0b3b66] text-white"
                icon={mode === 'login' ? undefined : <UserPlus />}
                iconPosition="start"
                disabled={busy}
              >
                {mode === 'login'
                  ? busy
                    ? 'Đang đăng nhập…'
                    : 'Đăng nhập'
                  : busy
                    ? 'Đang tạo tài khoản…'
                    : 'Tạo tài khoản'}
              </GlassButton>
            </form>

            {mode === 'login' && (
              <details className="sd-auth-code" open={requestedPath?.startsWith('/teacher')}>
                <summary>
                  <KeyRound size={14} aria-hidden="true" /> Giảng viên có mã truy cập?
                </summary>
                <form onSubmit={(e) => void submitAccessCode(e)}>
                  <input
                    type="password"
                    value={accessCode}
                    onChange={(e) => setAccessCode(e.target.value)}
                    aria-label="Mã giảng viên hoặc mã Admin"
                    placeholder="Mã giảng viên hoặc mã Admin"
                    autoComplete="off"
                    maxLength={256}
                  />
                  <button type="submit" className="btn" disabled={busy || !accessCode.trim()}>
                    Mở phòng giảng viên
                  </button>
                </form>
              </details>
            )}

            {mode === 'login' && demoEnabled && (
              <div className="sd-auth-quick">
                <span>Điền nhanh tài khoản dùng thử:</span>
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('minh.tn2614819@sis.hust.edu.vn');
                      setPassword('Hust@2026');
                    }}
                  >
                    SV mẫu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail('giangvien@hust.edu.vn');
                      setPassword('Hust@2026');
                    }}
                  >
                    GV mẫu
                  </button>
                </div>
              </div>
            )}
          </div>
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
