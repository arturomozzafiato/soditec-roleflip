import { Suspense } from 'react';
import { headers } from 'next/headers';
import AuthForm from '@/components/AuthForm';
import { isolatedDemo } from '@/lib/demo-access';
import { isAdmin } from '@/lib/auth';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { mailConfigured } from '@/lib/mailer';
import { publicOAuthProviderStatus } from '@/lib/oauth';

export const metadata = { title: 'Đăng nhập' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  await restoreDatabaseFromR2IfNeeded();
  const incoming = await headers();
  const req = new Request('http://localhost/login', { headers: incoming });
  const providers = publicOAuthProviderStatus(req, await isAdmin());
  const allowDemo = isolatedDemo();

  return (
    <main className="sd-container" style={{ maxWidth: 480, paddingTop: 24, paddingBottom: 48 }}>
      <Suspense
        fallback={
          <div className="panel" style={{ padding: 28, minHeight: 380, display: 'grid', placeItems: 'center' }}>
            <span className="fine">Đang tải cổng đăng nhập…</span>
          </div>
        }
      >
        <AuthForm
          initialProviders={providers}
          demoEnabled={allowDemo}
          resetByEmail={mailConfigured()}
        />
      </Suspense>
    </main>
  );
}
