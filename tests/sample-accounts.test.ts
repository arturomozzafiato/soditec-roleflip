import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

process.env.ROLEFLIP_DATA_DIR = mkdtempSync(join(tmpdir(), 'roleflip-sample-'));

test('a real server closes the sample accounts whose password is public, and no others', async () => {
  const { AppError, db } = await import('../lib/store');
  const { disableSampleAccounts, isUserSessionCurrent, loginWithPassword, registerUser } = await import('../lib/users');
  const student = await registerUser({ email: 'an@example.com', password: 'MatKhau123', name: 'Nguyễn An' });
  // Tests seed the samples, as the local demo does.
  const sample = await loginWithPassword('giangvien@hust.edu.vn', 'Hust@2026');
  const issuedAt = Date.now() - 1_000;
  assert.equal(isUserSessionCurrent(sample.id, issuedAt), true);

  disableSampleAccounts(db());

  await assert.rejects(
    () => loginWithPassword('giangvien@hust.edu.vn', 'Hust@2026'),
    (err: unknown) => err instanceof AppError && err.status === 401,
  );
  assert.equal(isUserSessionCurrent(sample.id, issuedAt), false, 'sessions opened with the public password end');
  assert.equal((await loginWithPassword('an@example.com', 'MatKhau123')).id, student.id);
});
