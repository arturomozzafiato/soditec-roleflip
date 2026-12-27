import { clientAddress } from '@/lib/ai-guard';
import { adminLogin, adminLogout, currentAdminProfileId, isAdmin } from '@/lib/auth';
import { getFeinVoiceProfile } from '@/lib/fein-voice-profiles';
import { body, field, route } from '@/lib/http';
import { limitFailures } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    const [admin, adminProfileId] = await Promise.all([isAdmin(), currentAdminProfileId()]);
    return {
      isAdmin: admin,
      adminProfileId,
      profile: adminProfileId ? getFeinVoiceProfile(adminProfileId) : null,
    };
  });
}

export function POST(req: Request) {
  return route(async () => {
    const b = await body(req);
    const code = field(b.code, 120, 'mã Admin');
    const adminProfileId = await limitFailures([{ key: `code:${clientAddress(req)}`, max: 10 }], () =>
      adminLogin(code),
    );
    return {
      ok: true,
      role: 'admin' as const,
      adminProfileId,
      profile: getFeinVoiceProfile(adminProfileId),
    };
  });
}

export function DELETE() {
  return route(async () => {
    await adminLogout();
    return { ok: true };
  });
}
