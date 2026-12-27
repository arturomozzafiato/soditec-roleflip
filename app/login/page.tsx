import { Suspense } from 'react';
import { headers } from 'next/headers';
import AuthForm from '@/components/AuthForm';
import { isolatedDemo } from '@/lib/demo-access';
import Link from 'next/link';
import { currentUser, isAdmin } from '@/lib/auth';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { mailConfigured } from '@/lib/mailer';
import { safeNextPath } from '@/lib/next-path';
import { publicOAuthProviderStatus } from '@/lib/oauth';

export const metadata = { title: 'Đăng nhập' };
export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  await restoreDatabaseFromR2IfNeeded();
  const [user, { next }] = await Promise.all([currentUser(), searchParams]);
  const incoming = await headers();
  const req = new Request('http://localhost/login', { headers: incoming });
  const providers = publicOAuthProviderStatus(req, await isAdmin());
  const allowDemo = isolatedDemo();

  return (
    <main className="sd-container" style={{ maxWidth: 480, paddingTop: 24, paddingBottom: 48 }}>
      {user && (
        <div className="sd-signed-in" role="status">
          <span>
            Bạn đang đăng nhập với tên <strong>{user.name}</strong>.
          </span>
          <Link href={safeNextPath(next) ?? '/'} className="sd-btn-outline">
            Tiếp tục
          </Link>
        </div>
      )}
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
