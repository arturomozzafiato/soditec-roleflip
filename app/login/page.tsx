import { Suspense } from 'react';
import AuthForm from '@/components/AuthForm';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <main className="sd-container" style={{ maxWidth: 520, paddingTop: 40 }}>
      <Suspense fallback={null}>
        <AuthForm />
      </Suspense>
    </main>
  );
}
