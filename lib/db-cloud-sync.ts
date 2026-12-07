import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getR2Config, r2PresignedGetUrl, r2PutObject } from './cloud-storage';
import { closeDbForRestore, db, getDataDirectory, isDbOpen } from './store';

const R2_SQLITE_KEY = 'state/roleflip.sqlite.enc';
const MAGIC = Buffer.from('RFDB1', 'ascii');
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let activeSyncPromise: Promise<void> | null = null;
let queuedAnotherSync = false;
let restorePromise: Promise<void> | null = null;
let restoreVerified = false;

function isBuildPhase(): boolean {
  return (
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.npm_lifecycle_event === 'build' ||
    (process.argv.some((a) => a.includes('next')) && process.argv.includes('build'))
  );
}

function encryptionKey(): Buffer | null {
  const raw = (
    process.env.ROLEFLIP_COOKIE_SECRET ||
    process.env.ROLEFLIP_TEACHER_CODE ||
    process.env.R2_SECRET_ACCESS_KEY ||
    ''
  ).trim();
  if (!raw) return null;
  return createHash('sha256').update(`roleflip-sqlite-aes256:${raw}`).digest();
}

function encryptSqlite(plain: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, iv, tag, enc]);
}

function decryptSqlite(blob: Buffer, key: Buffer): Buffer | null {
  if (blob.byteLength < MAGIC.length + 12 + 16 + 32) return null;
  if (!blob.subarray(0, MAGIC.length).equals(MAGIC)) return null;
  const iv = blob.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = blob.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const enc = blob.subarray(MAGIC.length + 28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

/**
 * Restores AES-256-GCM encrypted `roleflip.sqlite` snapshot from Cloudflare R2 on serverless cold start
 * (Firebase App Hosting / Cloud Run) before `db()` opens `/tmp/roleflip-data/roleflip.sqlite`.
 */
export async function restoreDatabaseFromR2IfNeeded(): Promise<void> {
  if (isBuildPhase() || process.env.ROLEFLIP_R2_DB_SYNC === '0' || !getR2Config()) return;
  if (restoreVerified) return;
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    const key = encryptionKey();
    if (!key) return;
    const dir = getDataDirectory();
    const sqlitePath = path.resolve(dir, 'roleflip.sqlite');

    // Never clobber an already-open live SQLite connection mid-request
    if (isDbOpen()) {
      restoreVerified = true;
      return;
    }

    // On local persistent disk (not /tmp), if DB already exists before cold start, mark verified
    if (!process.env.K_SERVICE && existsSync(sqlitePath)) {
      restoreVerified = true;
      return;
    }

    const url = r2PresignedGetUrl(R2_SQLITE_KEY, 300);
    if (!url) return;

    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
      if (res.status === 404) {
        // First ever deployment on this bucket: safe to allow future snapshots
        restoreVerified = true;
        return;
      }
      if (!res.ok) {
        console.warn(`[db-cloud-sync] R2 snapshot GET returned ${res.status}; skipping overwrite.`);
        return;
      }
      const remoteBytes = Buffer.from(await res.arrayBuffer());
      if (remoteBytes.byteLength > 64) {
        const plain = decryptSqlite(remoteBytes, key);
        if (plain && plain.subarray(0, 15).toString('ascii') === 'SQLite format 3') {
          closeDbForRestore();
          await mkdir(dir, { recursive: true });
          await rm(sqlitePath + '-wal', { force: true }).catch(() => {});
          await rm(sqlitePath + '-shm', { force: true }).catch(() => {});
          await writeFile(sqlitePath, plain);
          restoreVerified = true;
          console.log(`[db-cloud-sync] Restored encrypted SQLite snapshot (${plain.byteLength} bytes) from R2.`);
        }
      }
    } catch (err) {
      console.warn('[db-cloud-sync] Cold-start restore skipped:', err);
    }
  })().finally(() => {
    restorePromise = null;
  });

  await restorePromise;
}

/**
 * Debounced non-blocking background AES-256-GCM snapshot of `roleflip.sqlite` to Cloudflare R2
 * so accounts, enrollments, AI courses, and personal reports survive serverless scale-to-zero.
 */
export function scheduleDatabaseCloudSync(): void {
  if (isBuildPhase() || process.env.ROLEFLIP_R2_DB_SYNC === '0' || !getR2Config()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void flushDatabaseCloudSyncNow();
  }, 2000);
}

/**
 * Immediate AES-256-GCM SQLite snapshot flush to Cloudflare R2 (coalesced safely across concurrent callers)
 * so critical course-generation checkpoints survive immediate serverless scale-to-zero.
 */
export async function flushDatabaseCloudSyncNow(): Promise<void> {
  if (isBuildPhase() || process.env.ROLEFLIP_R2_DB_SYNC === '0' || !getR2Config()) return;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (activeSyncPromise) {
    queuedAnotherSync = true;
    await activeSyncPromise;
    return;
  }
  activeSyncPromise = (async () => {
    do {
      queuedAnotherSync = false;
      await pushSnapshotOnce();
    } while (queuedAnotherSync);
  })().finally(() => {
    activeSyncPromise = null;
  });
  await activeSyncPromise;
}

async function pushSnapshotOnce(): Promise<void> {
  if (isBuildPhase()) return;
  if (!restoreVerified) {
    await restoreDatabaseFromR2IfNeeded();
    if (!restoreVerified) return;
  }
  const key = encryptionKey();
  if (!getR2Config() || !key) return;
  const dir = getDataDirectory();
  const snapshotPath = path.resolve(dir, `roleflip-snapshot-${process.pid}.sqlite`);
  try {
    await rm(snapshotPath, { force: true });
    const d = db();
    const escaped = snapshotPath.replace(/'/g, "''");
    d.exec(`VACUUM INTO '${escaped}'`);
    const plain = await readFile(snapshotPath);
    const encrypted = encryptSqlite(plain, key);
    await r2PutObject(R2_SQLITE_KEY, encrypted, 'application/octet-stream', 'no-store');
  } catch (err) {
    console.warn('[db-cloud-sync] Snapshot upload skipped:', err);
  } finally {
    await rm(snapshotPath, { force: true }).catch(() => {});
  }
}
