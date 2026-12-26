import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getR2Config, r2PresignedGetUrl, r2PutObject, r2UploadObject, R2PreconditionError } from './cloud-storage';
import { AppError, closeDbForRestore, db, getDataDirectory, setSnapshotRestorePending } from './store';

const DEFAULT_SNAPSHOT_KEY = 'state/roleflip.sqlite.enc';
const MAGIC = Buffer.from('RFDB1', 'ascii');

type DbCloudSyncGlobalState = {
  syncTimer: ReturnType<typeof setTimeout> | null;
  activeSyncPromise: Promise<boolean> | null;
  queuedAnotherSync: boolean;
  restorePromise: Promise<void> | null;
  snapshotEtag?: string | null;
  snapshotConflict?: boolean;
  backupDate?: string;
  purgeDone: boolean;
  purgePromise: Promise<void> | null;
};
const gSync = globalThis as typeof globalThis & { __rfDbCloudSync?: DbCloudSyncGlobalState };
const syncState: DbCloudSyncGlobalState = (gSync.__rfDbCloudSync ??= {
  syncTimer: null,
  activeSyncPromise: null,
  queuedAnotherSync: false,
  restorePromise: null,
  purgeDone: false,
  purgePromise: null,
});

function isBuildPhase(): boolean {
  return (
    process.env.NEXT_PHASE === 'phase-production-build' ||
    process.env.npm_lifecycle_event === 'build' ||
    (process.argv.some((a) => a.includes('next')) && process.argv.includes('build'))
  );
}

export function databaseCloudSyncEnabled(): boolean {
  return !isBuildPhase() && process.env.ROLEFLIP_R2_DB_SYNC === '1';
}

function snapshotKey(): string {
  return process.env.ROLEFLIP_R2_DB_KEY?.trim() || DEFAULT_SNAPSHOT_KEY;
}

function encryptionKey(): Buffer | null {
  const raw = process.env.ROLEFLIP_DB_SNAPSHOT_SECRET?.trim() ||
    process.env.ROLEFLIP_COOKIE_SECRET?.trim();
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

/** Restores the authoritative snapshot before serving requests or starting course workers. */
export async function restoreDatabaseFromR2IfNeeded(): Promise<void> {
  if (!databaseCloudSyncEnabled()) return;
  if (syncState.snapshotConflict) {
    throw new AppError('Dữ liệu khóa học vừa thay đổi trên máy chủ khác. Vui lòng thử lại sau.', 503);
  }
  if (syncState.snapshotEtag === undefined && !syncState.restorePromise) {
    setSnapshotRestorePending(true);
    syncState.restorePromise = restoreSnapshot()
      .then(() => setSnapshotRestorePending(false))
      .finally(() => {
        syncState.restorePromise = null;
      });
  }
  if (syncState.restorePromise) await syncState.restorePromise;
  await ensureAdminAccountExists();
}

async function restoreSnapshot(): Promise<void> {
  const key = encryptionKey();
  const url = r2PresignedGetUrl(snapshotKey(), 300, { direct: true });
  if (!key || !url) {
    console.error('[db-cloud-sync] Snapshot credentials are missing.');
    throw new AppError('Kho dữ liệu khóa học chưa sẵn sàng. Vui lòng thử lại sau.', 503);
  }
  const dir = getDataDirectory();
  const target = path.join(dir, 'roleflip.sqlite');
  const temporary = path.join(dir, `roleflip-restore-${process.pid}.sqlite`);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
      if (res.status === 404 && process.env.ROLEFLIP_R2_DB_ALLOW_EMPTY === '1') {
        await res.body?.cancel();
        syncState.snapshotEtag = null;
        return;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`Snapshot GET returned ${res.status}`);
      }
      const etag = res.headers.get('etag');
      if (!etag) throw new Error('Snapshot has no ETag');
      const plain = decryptSqlite(Buffer.from(await res.arrayBuffer()), key);
      if (!plain?.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'ascii'))) {
        throw new Error('Snapshot is not a SQLite database');
      }
      await mkdir(dir, { recursive: true });
      await writeFile(temporary, plain, { mode: 0o600 });
      closeDbForRestore();
      await rm(target + '-wal', { force: true });
      await rm(target + '-shm', { force: true });
      await rename(temporary, target);
      syncState.snapshotEtag = etag;
      console.log(`[db-cloud-sync] Restored encrypted SQLite snapshot (${plain.byteLength} bytes) from R2.`);
      return;
    } catch (err) {
      console.warn(`[db-cloud-sync] Cold-start restore attempt ${attempt + 1}/3 failed:`, err);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }
  throw new AppError('Kho dữ liệu khóa học tạm thời chưa sẵn sàng. Vui lòng thử lại sau.', 503);
}

async function ensureAdminAccountExists(): Promise<void> {
  if (
    syncState.purgeDone ||
    isBuildPhase() ||
    Boolean(process.env.NODE_TEST_CONTEXT)
  ) {
    return;
  }
  if (syncState.purgePromise) return syncState.purgePromise;

  syncState.purgePromise = (async () => {
    try {
      const d = db();
      d.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL,
          provider TEXT NOT NULL,
          mssv TEXT,
          password_hash TEXT,
          salt TEXT,
          created_at TEXT NOT NULL
        );
      `);
      const existing = d
        .prepare('SELECT id, role FROM users WHERE LOWER(email) = LOWER(?)')
        .get('minhtn.edu@gmail.com') as { id: string; role: string } | undefined;
      if (!existing) {
        d.prepare(
          'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(
          'admin-minh-soditec',
          'minhtn.edu@gmail.com',
          'Trịnh Nhật Minh',
          'admin',
          'gmail',
          null,
          null,
          null,
          new Date().toISOString(),
        );
        scheduleDatabaseCloudSync();
      } else if (existing.role !== 'admin') {
        d.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existing.id);
        scheduleDatabaseCloudSync();
      }
      syncState.purgeDone = true;
    } catch (err) {
      console.warn('[db-cloud-sync] Admin check skipped:', err);
    } finally {
      syncState.purgePromise = null;
    }
  })();

  await syncState.purgePromise;
}

/**
 * Debounced non-blocking background AES-256-GCM snapshot of `roleflip.sqlite` to Cloudflare R2
 * so accounts, enrollments, AI courses, and personal reports survive serverless scale-to-zero.
 */
export function scheduleDatabaseCloudSync(): void {
  if (!databaseCloudSyncEnabled()) return;
  if (syncState.syncTimer) clearTimeout(syncState.syncTimer);
  syncState.syncTimer = setTimeout(() => {
    syncState.syncTimer = null;
    void flushDatabaseCloudSyncNow();
  }, 2000);
}

/**
 * Immediate AES-256-GCM SQLite snapshot flush to Cloudflare R2 (coalesced safely across concurrent callers)
 * so critical course-generation checkpoints survive immediate serverless scale-to-zero.
 */
export class CloudSnapshotError extends AppError {
  constructor(message: string) {
    super('Chưa thể lưu dữ liệu khóa học lên đám mây. Vui lòng thử lại.', 503);
    console.warn('[db-cloud-sync]', message);
  }
}

export async function flushDatabaseCloudSyncNow(required = false): Promise<void> {
  if (!databaseCloudSyncEnabled()) {
    if (required) throw new CloudSnapshotError('Cloud database snapshots are not configured');
    return;
  }
  if (syncState.syncTimer) {
    clearTimeout(syncState.syncTimer);
    syncState.syncTimer = null;
  }
  if (syncState.activeSyncPromise) {
    syncState.queuedAnotherSync = true;
    if (!(await syncState.activeSyncPromise) && required) throw new CloudSnapshotError('Cloud snapshot upload failed');
    return;
  }
  syncState.activeSyncPromise = (async () => {
    let saved: boolean;
    do {
      syncState.queuedAnotherSync = false;
      saved = await pushSnapshotOnce();
    } while (syncState.queuedAnotherSync);
    return saved;
  })().finally(() => {
    syncState.activeSyncPromise = null;
  });
  if (!(await syncState.activeSyncPromise) && required) throw new CloudSnapshotError('Cloud snapshot upload failed');
}

async function pushSnapshotOnce(): Promise<boolean> {
  const key = encryptionKey();
  if (!getR2Config() || !key || syncState.snapshotConflict) return false;
  const objectKey = snapshotKey();
  const dir = getDataDirectory();
  const snapshotPath = path.resolve(dir, `roleflip-snapshot-${process.pid}.sqlite`);
  try {
    await restoreDatabaseFromR2IfNeeded();
    const expectedEtag = syncState.snapshotEtag;
    if (expectedEtag === undefined) return false;
    await rm(snapshotPath, { force: true });
    const escaped = snapshotPath.replace(/'/g, "''");
    db().exec(`VACUUM INTO '${escaped}'`);
    const encrypted = encryptSqlite(await readFile(snapshotPath), key);
    const writeId = randomUUID();
    const etag = await writeSnapshot(objectKey, encrypted, expectedEtag, writeId);
    syncState.snapshotEtag = etag;
    await backupSnapshot(objectKey, encrypted);
    return true;
  } catch (err) {
    if (err instanceof R2PreconditionError) syncState.snapshotConflict = true;
    console.warn('[db-cloud-sync] Snapshot upload failed:', err);
    return false;
  } finally {
    await rm(snapshotPath, { force: true }).catch(() => {});
  }
}

async function writeSnapshot(
  objectKey: string,
  encrypted: Buffer,
  etag: string | null,
  writeId: string,
): Promise<string> {
  try {
    const updated = await r2UploadObject(objectKey, encrypted, 'application/octet-stream', 'no-store', {
      etag,
      writeId,
    });
    if (updated) return updated;
    throw new Error('Snapshot upload returned no ETag');
  } catch (err) {
    // A response can be lost after R2 commits the upload.
    const url = r2PresignedGetUrl(objectKey, 60, { direct: true, method: 'HEAD' });
    if (url) {
      const res = await fetch(url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5_000) }).catch(() => null);
      const confirmedEtag = res?.headers.get('etag');
      if (res?.ok && confirmedEtag && res.headers.get('x-amz-meta-write-id') === writeId) {
        return confirmedEtag;
      }
    }
    throw err;
  }
}

async function backupSnapshot(objectKey: string, encrypted: Buffer): Promise<void> {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  if (syncState.backupDate === date) return;
  try {
    await r2PutObject(`${objectKey}.backup-${now.getUTCDay()}`, encrypted, 'application/octet-stream', 'no-store');
    syncState.backupDate = date;
  } catch (err) {
    console.warn('[db-cloud-sync] Daily backup upload failed:', err);
  }
}
