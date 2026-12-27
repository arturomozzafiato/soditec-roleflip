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
  let stored: { body: Buffer; etag: string } | null = null;
  let version = 0;
  let reads = 0;
  const conditions: Array<string | null> = [];
  const writes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const object = new URL(url);
    assert.equal(object.hostname, 'test.r2.cloudflarestorage.com');
    if (options.method === 'HEAD') return new Response(null, { status: 404 });
    if (options.method !== 'PUT') {
      reads++;
      if (stored) return new Response(new Uint8Array(stored.body), { headers: { etag: stored.etag } });
      return new Response(null, { status: missing ? 404 : 503 });
    }
    const headers = new Headers(options.headers);
    writes.push(object.pathname);
    const body = Buffer.from(options.body as Uint8Array);
    assert.equal(body.subarray(0, 5).toString('ascii'), 'RFDB1');
    if (!object.pathname.endsWith('.enc')) return new Response(null, { headers: { etag: '"backup"' } });
    const expected = headers.get('if-none-match') ?? headers.get('if-match');
    conditions.push(expected);
    if (stored ? expected !== stored.etag : expected !== '*') return new Response(null, { status: 412 });
    stored = { body, etag: `"v${++version}"` };
    return new Response(null, { headers: { etag: stored.etag } });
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

  // Nothing changed, so nothing is uploaded.
  await flushDatabaseCloudSyncNow(true);
  assert.deepEqual(conditions, ['*']);

  // Another server takes over from a state that holds its own rows and an older table layout.
  const value = (k: string) => db().prepare('SELECT v FROM config WHERE k = ?').get(k)?.v;
  db().exec("INSERT INTO config VALUES ('theirs', 'kept'), ('both', 'remote'); CREATE TABLE notes (id TEXT PRIMARY KEY)");
  await flushDatabaseCloudSyncNow(true);
  const otherServer = stored!.body;
  db().exec("DELETE FROM config WHERE k = 'theirs'; UPDATE config SET v = 'older' WHERE k = 'both'");
  await flushDatabaseCloudSyncNow(true);
  assert.equal(value('theirs'), undefined);
  stored = { body: otherServer, etag: '"other"' };

  // Writes made here in the meantime are replayed on top of it. Neither side is lost, and requests keep working.
  conditions.length = 0;
  db().exec(
    "INSERT INTO config VALUES ('mine', 'kept'); UPDATE config SET v = 'local' WHERE k = 'both'; ALTER TABLE notes ADD COLUMN body TEXT NOT NULL DEFAULT ''; CREATE TABLE extra (id TEXT PRIMARY KEY); INSERT INTO notes VALUES ('n1', 'text'); INSERT INTO extra VALUES ('e1')",
  );
  await flushDatabaseCloudSyncNow(true);
  assert.deepEqual(conditions, ['"v3"', '"other"']);
  assert.deepEqual(
    [value('local'), value('theirs'), value('mine'), value('both')],
    ['keep', 'kept', 'kept', 'local'],
  );
  assert.equal(db().prepare("SELECT body FROM notes WHERE id = 'n1'").get()?.body, 'text');
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM extra').get()?.n, 1);
  const after = await route(async () => ({ mine: value('mine') }));
  assert.equal(after.status, 200);
});
