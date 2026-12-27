import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { body, route } from '@/lib/http';
import { resetPasswordWithToken } from '@/lib/users';

export function POST(req: Request) {
  return route(async () => {
    const data = (await body(req)) as Record<string, unknown>;
    await resetPasswordWithToken(data.token, data.password);
    await flushDatabaseCloudSyncNow().catch(() => {});
    return { ok: true };
  });
}
