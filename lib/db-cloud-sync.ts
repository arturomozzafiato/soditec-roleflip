import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { renameSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { constants, type DatabaseSync, type Session } from 'node:sqlite';
import { getR2Config, r2PresignedGetUrl, r2PutObject, r2UploadObject, R2PreconditionError } from './cloud-storage';
import { AppError, closeDbForRestore, db, getDataDirectory, setSnapshotRestorePending } from './store';

const DEFAULT_SNAPSHOT_KEY = 'state/roleflip.sqlite.enc';
const MAGIC = Buffer.from('RFDB1', 'ascii');

const QUIET_MS = 2_000;
const MAX_WAIT_MS = 6_000;
const RETRY_MS = 15_000;

/** Records the writes made since the last upload, so they can be replayed onto another server's snapshot. */
type WriteTracker = { connection: DatabaseSync; session: Session; syncedChanges: number };

type DbCloudSyncGlobalState = {
  syncTimer: ReturnType<typeof setTimeout> | null;
  waitingSince: number | null;
  activeSyncPromise: Promise<boolean> | null;
  nextSyncPromise: Promise<boolean> | null;
  restorePromise: Promise<void> | null;
  snapshotEtag?: string | null;
  tracker?: WriteTracker;
  pendingChangesets: Uint8Array[];
  backupDate?: string;
  purgeDone: boolean;
  purgePromise: Promise<void> | null;
};
const gSync = globalThis as typeof globalThis & { __rfDbCloudSync?: DbCloudSyncGlobalState };
const syncState: DbCloudSyncGlobalState = (gSync.__rfDbCloudSync ??= {
  syncTimer: null,
  waitingSince: null,
  activeSyncPromise: null,
  nextSyncPromise: null,
  restorePromise: null,
  pendingChangesets: [],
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
  if (syncState.snapshotEtag === undefined && !syncState.restorePromise) {
    setSnapshotRestorePending(true);
    syncState.restorePromise = restoreSnapshot()
      .then(() => {
        setSnapshotRestorePending(false);
        writeTracker();
      })
      .finally(() => {
        syncState.restorePromise = null;
      });
  }
  if (syncState.restorePromise) await syncState.restorePromise;
  await ensureAdminAccountExists();
}

type RemoteSnapshot = { plain: Buffer; etag: string };

/** Returns null only when storage answered that the snapshot does not exist. */
async function downloadSnapshot(key: Buffer, url: string): Promise<RemoteSnapshot | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status === 404) return null;
    throw new Error(`Snapshot GET returned ${res.status}`);
  }
  const etag = res.headers.get('etag');
  if (!etag) throw new Error('Snapshot has no ETag');
  const plain = decryptSqlite(Buffer.from(await res.arrayBuffer()), key);
  if (!plain?.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'ascii'))) {
    throw new Error('Snapshot is not a SQLite database');
  }
  return { plain, etag };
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
      const remote = await downloadSnapshot(key, url);
      if (!remote) {
        if (process.env.ROLEFLIP_R2_DB_ALLOW_EMPTY !== '1') throw new Error('Snapshot GET returned 404');
        syncState.snapshotEtag = null;
        return;
      }
      await mkdir(dir, { recursive: true });
      await writeFile(temporary, remote.plain, { mode: 0o600 });
      closeDbForRestore();
      await rm(target + '-wal', { force: true });
      await rm(target + '-shm', { force: true });
      await rename(temporary, target);
      syncState.snapshotEtag = remote.etag;
      console.log(`[db-cloud-sync] Restored encrypted SQLite snapshot (${remote.plain.byteLength} bytes) from R2.`);
      return;
    } catch (err) {
      console.warn(`[db-cloud-sync] Cold-start restore attempt ${attempt + 1}/3 failed:`, err);
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }
  throw new AppError('Kho dữ liệu khóa học tạm thời chưa sẵn sàng. Vui lòng thử lại sau.', 503);
}

function totalChanges(connection: DatabaseSync): number {
  return Number(connection.prepare('SELECT total_changes() AS n').get()?.n ?? 0);
}

function writeTracker(): WriteTracker {
  const connection = db();
  if (syncState.tracker?.connection !== connection) {
    syncState.tracker = { connection, session: connection.createSession(), syncedChanges: 0 };
  }
  return syncState.tracker;
}

/** Moves what was recorded so far into the pending list and starts a new recording. */
function rotateTracker(tracker: WriteTracker): void {
  const changeset = tracker.session.changeset();
  tracker.session.close();
  if (changeset.byteLength) syncState.pendingChangesets.push(changeset);
  tracker.session = tracker.connection.createSession();
}

function hasUnsyncedWrites(): boolean {
  if (syncState.snapshotEtag === null || syncState.pendingChangesets.length > 0) return true;
  const tracker = writeTracker();
  return totalChanges(tracker.connection) !== tracker.syncedChanges;
}

/** Call after any request: whatever it wrote reaches the cloud, even when the writer forgot to ask. */
export function noteDatabaseWrites(): void {
  if (!databaseCloudSyncEnabled() || syncState.snapshotEtag === undefined || syncState.restorePromise) return;
  if (!syncState.syncTimer && hasUnsyncedWrites()) scheduleDatabaseCloudSync();
}

/** Brings tables and columns that only exist locally into a snapshot written by an older version. */
function alignSchema(target: DatabaseSync, objects: SchemaObject[]): void {
  const present = new Set(target.prepare('SELECT name FROM sqlite_master').all().map((row) => String(row.name)));
  for (const object of objects) {
    if (!present.has(object.name)) {
      target.exec(object.sql);
      continue;
    }
    if (object.type !== 'table') continue;
    const table = object.name.replace(/"/g, '""');
    const existing = new Set(target.prepare(`PRAGMA table_info("${table}")`).all().map((row) => String(row.name)));
    for (const column of object.columns) {
      if (existing.has(column.name)) continue;
      const fallback = column.dflt_value === null ? '' : ` DEFAULT ${column.dflt_value}`;
      const required = column.notnull && fallback ? ' NOT NULL' : '';
      target.exec(`ALTER TABLE "${table}" ADD COLUMN "${column.name.replace(/"/g, '""')}" ${column.type}${required}${fallback}`);
    }
  }
}

type SchemaObject = {
  type: string;
  name: string;
  sql: string;
  columns: Array<{ name: string; type: string; notnull: number; dflt_value: string | null }>;
};

function readSchema(source: DatabaseSync): SchemaObject[] {
  const rows = source
    .prepare(
      "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'table' DESC",
    )
    .all() as Array<{ type: string; name: string; sql: string }>;
  return rows.map((row) => ({
    ...row,
    columns:
      row.type === 'table'
        ? (source.prepare(`PRAGMA table_info("${row.name.replace(/"/g, '""')}")`).all() as SchemaObject['columns'])
        : [],
  }));
}

/**
 * Another server saved first, which happens on every rollout. Take its snapshot and replay the writes
 * made here on top. Rows changed on both sides keep the local version.
 */
async function mergeRemoteSnapshot(key: Buffer): Promise<void> {
  const url = r2PresignedGetUrl(snapshotKey(), 300, { direct: true });
  if (!url) throw new Error('Snapshot credentials are missing');
  const remote = await downloadSnapshot(key, url);
  if (!remote) {
    // The object is gone, so the copy on this server is the most complete one left.
    syncState.snapshotEtag = null;
    return;
  }
  const target = path.join(getDataDirectory(), 'roleflip.sqlite');
  const temporary = path.join(getDataDirectory(), `roleflip-merge-${process.pid}.sqlite`);
  try {
    await writeFile(temporary, remote.plain, { mode: 0o600 });
    // Synchronous from here on: no request may write between reading the changes and replaying them.
    const local = writeTracker();
    rotateTracker(local);
    const schema = readSchema(local.connection);
    closeDbForRestore();
    syncState.tracker = undefined;
    rmSync(target + '-wal', { force: true });
    rmSync(target + '-shm', { force: true });
    renameSync(temporary, target);
    const merged = db();
    alignSchema(merged, schema);
    for (const changeset of syncState.pendingChangesets) {
      merged.applyChangeset(changeset, {
        onConflict: (kind) =>
          kind === constants.SQLITE_CHANGESET_DATA || kind === constants.SQLITE_CHANGESET_CONFLICT
            ? constants.SQLITE_CHANGESET_REPLACE
            : constants.SQLITE_CHANGESET_OMIT,
      });
    }
    writeTracker();
    syncState.snapshotEtag = remote.etag;
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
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
 * Debounced background AES-256-GCM snapshot of `roleflip.sqlite` to Cloudflare R2, so accounts, enrollments,
 * AI courses and personal reports survive serverless scale-to-zero. Steady traffic cannot postpone it forever.
 */
export function scheduleDatabaseCloudSync(): void {
  if (!databaseCloudSyncEnabled()) return;
  const now = Date.now();
  syncState.waitingSince ??= now;
  startSyncTimer(Math.max(0, Math.min(QUIET_MS, syncState.waitingSince + MAX_WAIT_MS - now)));
}

function startSyncTimer(delay: number): void {
  if (syncState.syncTimer) clearTimeout(syncState.syncTimer);
  syncState.syncTimer = setTimeout(() => {
    syncState.syncTimer = null;
    void flushDatabaseCloudSyncNow();
  }, delay);
  // A pending save must not keep a script or test process alive.
  syncState.syncTimer.unref?.();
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
  syncState.waitingSince = null;
  if (!(await requestSync()) && required) throw new CloudSnapshotError('Cloud snapshot upload failed');
}

function requestSync(): Promise<boolean> {
  if (syncState.nextSyncPromise) return syncState.nextSyncPromise;
  if (!syncState.activeSyncPromise) return startSync();
  // Everyone who writes during an upload shares the single upload that follows it.
  syncState.nextSyncPromise = syncState.activeSyncPromise.then(() => {
    syncState.nextSyncPromise = null;
    return startSync();
  });
  return syncState.nextSyncPromise;
}

function startSync(): Promise<boolean> {
  const run = pushSnapshotOnce().then((saved) => {
    syncState.activeSyncPromise = null;
    if (!saved && !syncState.syncTimer) startSyncTimer(RETRY_MS);
    return saved;
  });
  syncState.activeSyncPromise = run;
  return run;
}

/** Saves the last writes when Cloud Run stops this instance. Needs NEXT_MANUAL_SIG_HANDLE=1. */
export function flushDatabaseOnShutdown(): void {
  if (!databaseCloudSyncEnabled() || process.env.NEXT_MANUAL_SIG_HANDLE !== '1') return;
  process.once('SIGTERM', () => {
    const exit = () => process.exit(0);
    // Cloud Run kills the process ten seconds after SIGTERM.
    setTimeout(exit, 9_000);
    flushDatabaseCloudSyncNow().then(exit, exit);
  });
}

async function pushSnapshotOnce(): Promise<boolean> {
  const key = encryptionKey();
  if (!getR2Config() || !key) return false;
  try {
    await restoreDatabaseFromR2IfNeeded();
    for (let attempt = 1; ; attempt++) {
      if (!hasUnsyncedWrites()) return true;
      try {
        await uploadSnapshot(key);
        return true;
      } catch (err) {
        if (!(err instanceof R2PreconditionError) || attempt === 4) throw err;
        console.warn('[db-cloud-sync] Another server saved first. Merging its snapshot.');
        await mergeRemoteSnapshot(key);
      }
    }
  } catch (err) {
    console.warn('[db-cloud-sync] Snapshot upload failed:', err);
    return false;
  }
}

async function uploadSnapshot(key: Buffer): Promise<void> {
  const objectKey = snapshotKey();
  const snapshotPath = path.resolve(getDataDirectory(), `roleflip-snapshot-${process.pid}.sqlite`);
  try {
    await rm(snapshotPath, { force: true });
    // Synchronous until the recording restarts: the file and the list of covered writes must match.
    const tracker = writeTracker();
    tracker.connection.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);
    const changes = totalChanges(tracker.connection);
    rotateTracker(tracker);
    const covered = syncState.pendingChangesets.length;

    const encrypted = encryptSqlite(await readFile(snapshotPath), key);
    syncState.snapshotEtag = await writeSnapshot(objectKey, encrypted, syncState.snapshotEtag ?? null, randomUUID());
    syncState.pendingChangesets.splice(0, covered);
    tracker.syncedChanges = changes;
    await backupSnapshot(objectKey, encrypted);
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
  const backupKey = `${objectKey}.backup-${now.getUTCDay()}`;
  try {
    // A restarted server must not replace this morning's backup with whatever went wrong since.
    const url = r2PresignedGetUrl(backupKey, 60, { direct: true, method: 'HEAD' });
    const head = url
      ? await fetch(url, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5_000) }).catch(() => null)
      : null;
    const savedAt = Date.parse(head?.headers.get('last-modified') || '');
    if (!head?.ok || !savedAt || new Date(savedAt).toISOString().slice(0, 10) !== date) {
      await r2PutObject(backupKey, encrypted, 'application/octet-stream', 'no-store');
    }
    syncState.backupDate = date;
  } catch (err) {
    console.warn('[db-cloud-sync] Daily backup upload failed:', err);
  }
}
