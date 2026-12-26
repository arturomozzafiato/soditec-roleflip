import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { register } from '../instrumentation';
import { route } from '../lib/http';
import { closeDbForRestore, db } from '../lib/store';
import { CloudSnapshotError, flushDatabaseCloudSyncNow, restoreDatabaseFromR2IfNeeded } from '../lib/db-cloud-sync';

test('cloud SQLite refuses an unverified restore, protects the primary object and keeps a backup', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'roleflip-r2-test-'));
  Object.assign(process.env, {
    ROLEFLIP_DATA_DIR: folder,
    ROLEFLIP_DB_SNAPSHOT_SECRET: 'test-snapshot-secret',
    ROLEFLIP_R2_DB_SYNC: '0',
    R2_ACCOUNT_ID: 'test',
    R2_ACCESS_KEY_ID: 'test',
    R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'test',
    R2_PUBLIC_BASE_URL: 'https://cdn.invalid',
  });
  t.after(async () => {
    closeDbForRestore();
    await rm(folder, { recursive: true, force: true });
  });
  let missing = true;
  let conflict = false;
  let reads = 0;
  const conditions: Array<string | null> = [];
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const object = new URL(url);
    assert.equal(object.hostname, 'test.r2.cloudflarestorage.com');
    if (options.method === 'HEAD') return new Response(null, { headers: { etag: '"other"' } });
    if (options.method !== 'PUT') {
      reads++;
      return new Response(null, { status: missing ? 404 : 503 });
    }
    const headers = new Headers(options.headers);
    writes.push(object.pathname);
    if (object.pathname.endsWith('.enc')) {
      conditions.push(headers.get('if-none-match') ?? headers.get('if-match'));
      if (conflict) return new Response(null, { status: 412 });
    }
    assert.equal(Buffer.from(options.body as Uint8Array).subarray(0, 5).toString('ascii'), 'RFDB1');
    return new Response(null, { headers: { etag: '"saved"' } });
  });

  await restoreDatabaseFromR2IfNeeded();
  await flushDatabaseCloudSyncNow();
  assert.equal(reads, 0);
  assert.deepEqual(writes, []);
  db().exec("INSERT INTO config VALUES ('local', 'keep')");
  const localPath = path.join(folder, 'roleflip.sqlite');
  const before = await readFile(localPath);

  process.env.ROLEFLIP_R2_DB_SYNC = '1';
  await register();
  assert.equal(reads, 3);
  assert.throws(db, { status: 503 });
  assert.deepEqual(await readFile(localPath), before);
  assert.deepEqual(writes, []);

  process.env.ROLEFLIP_R2_DB_ALLOW_EMPTY = '1';
  missing = false;
  const unavailable = await route(async () => {
    assert.fail('The handler should wait for a verified database');
  });
  assert.equal(unavailable.status, 503);
  await assert.rejects(flushDatabaseCloudSyncNow(true), CloudSnapshotError);
  assert.deepEqual(writes, []);

  missing = true;
  const recovered = await route(async () => db().prepare("SELECT v FROM config WHERE k = 'local'").get());
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { v: 'keep' });
  await flushDatabaseCloudSyncNow(true);
  assert.deepEqual(conditions, ['*']);
  assert.match(writes[1], /\.enc\.backup-[0-6]$/);

  conflict = true;
  await assert.rejects(flushDatabaseCloudSyncNow(true), CloudSnapshotError);
  assert.deepEqual(conditions, ['*', '"saved"']);
  await assert.rejects(restoreDatabaseFromR2IfNeeded(), { status: 503 });
});
