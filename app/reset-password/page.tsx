import type { Metadata } from 'next';
import ResetPasswordForm from '@/components/ResetPasswordForm';

export const metadata: Metadata = { title: 'Đặt lại mật khẩu', robots: { index: false } };

export default function ResetPasswordPage() {
  return (
    <main className="sd-container" style={{ maxWidth: 480, paddingTop: 24, paddingBottom: 48 }}>
      <ResetPasswordForm />
    </main>
  );
}
