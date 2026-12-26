import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAdmin } from '@/lib/auth';
import { databaseCloudSyncEnabled, flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { body, route } from '@/lib/http';
import {
  isLocalOAuthRequest,
  publicOAuthProviderStatus,
  saveStoredOAuthConfig,
} from '@/lib/oauth';
import { AppError } from '@/lib/store';

function upsertEnvLocalVars(updates: Record<string, string | undefined>) {
  try {
    const envPath = resolve(process.cwd(), '.env.local');
    const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
    const lines = existing ? existing.split(/\r?\n/) : [];
    const touched = new Set<string>();

    const updatedLines = lines.map((line) => {
      const match = line.match(/^([A-Za-z0-9_]+)=/);
      if (!match) return line;
      const key = match[1];
      if (key in updates && updates[key] !== undefined) {
        touched.add(key);
        const val = updates[key]!;
        process.env[key] = val;
        return `${key}=${val}`;
      }
      return line;
    });

    for (const [key, val] of Object.entries(updates)) {
      if (val === undefined || touched.has(key)) continue;
      process.env[key] = val;
      if (val) {
        updatedLines.push(`${key}=${val}`);
      }
    }

    writeFileSync(envPath, updatedLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', 'utf8');
  } catch {
    // On read-only cloud containers (e.g. Firebase App Hosting), SQLite/env vars handle configuration.
  }
}

export function GET(req: Request) {
  return route(async () => publicOAuthProviderStatus(req, await isAdmin()));
}

export function POST(req: Request) {
  return route(async () => {
    const local = isLocalOAuthRequest(req);
    const admin = await isAdmin();
    if (!local && !admin) {
      throw new AppError(
        'Chỉ quản trị viên hoặc môi trường máy trạm cục bộ mới được phép cập nhật cấu hình OAuth.',
        403,
      );
    }

    const data = (await body(req)) as Record<string, unknown>;
    const patch = {
      googleClientId:
        typeof data.googleClientId === 'string' ? data.googleClientId.trim() : undefined,
      googleClientSecret:
        typeof data.googleClientSecret === 'string' ? data.googleClientSecret.trim() : undefined,
      microsoftClientId:
        typeof data.microsoftClientId === 'string' ? data.microsoftClientId.trim() : undefined,
      microsoftClientSecret:
        typeof data.microsoftClientSecret === 'string'
          ? data.microsoftClientSecret.trim()
          : undefined,
      microsoftTenantId:
        typeof data.microsoftTenantId === 'string' ? data.microsoftTenantId.trim() : undefined,
    };

    if (local) {
      upsertEnvLocalVars({
        ...(patch.googleClientId !== undefined ? { GOOGLE_CLIENT_ID: patch.googleClientId } : {}),
        ...(patch.googleClientSecret !== undefined
          ? { GOOGLE_CLIENT_SECRET: patch.googleClientSecret }
          : {}),
        ...(patch.microsoftClientId !== undefined
          ? { MICROSOFT_CLIENT_ID: patch.microsoftClientId }
          : {}),
        ...(patch.microsoftClientSecret !== undefined
          ? { MICROSOFT_CLIENT_SECRET: patch.microsoftClientSecret }
          : {}),
        ...(patch.microsoftTenantId !== undefined
          ? { MICROSOFT_TENANT_ID: patch.microsoftTenantId || 'organizations' }
          : {}),
      });
    }

    const cfg = saveStoredOAuthConfig(patch);
    await flushDatabaseCloudSyncNow(databaseCloudSyncEnabled());
    return publicOAuthProviderStatus(req, admin, cfg);
  });
}
