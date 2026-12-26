import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { reserveAiCall } from '../lib/ai-quota';
import { validateAuthForm } from '../lib/auth-form';
import { feinGreeting, isFeinGreeting } from '../lib/fein-greeting';
import { AppError, closeDbForRestore } from '../lib/store';

const dir = mkdtempSync(join(tmpdir(), 'roleflip-forms-'));
process.env.ROLEFLIP_DATA_DIR = dir;
after(() => {
  closeDbForRestore();
  rmSync(dir, { recursive: true, force: true });
});

const empty = { name: '', email: '', password: '', role: 'student' as const, teacherCode: '' };
const refused = (e: unknown) => e instanceof AppError && e.status === 429;

test('an empty form reports every missing field, in screen order', () => {
  assert.deepEqual(Object.keys(validateAuthForm('login', empty)), ['email', 'password']);
  assert.deepEqual(Object.keys(validateAuthForm('register', { ...empty, role: 'teacher' })), [
    'name',
    'email',
    'password',
    'teacherCode',
  ]);
  assert.deepEqual(validateAuthForm('login', { ...empty, email: ' a@b.vn ', password: 'x' }), {});
  assert.ok(validateAuthForm('login', { ...empty, email: 'a@b', password: 'x' }).email);
});

test('Fein claims to listen only while the microphone is open', () => {
  assert.match(feinGreeting({ listening: true, micBlocked: false }), /đang nghe/);
  for (const micBlocked of [true, false]) {
    const text = feinGreeting({ listening: false, micBlocked });
    assert.doesNotMatch(text, /đang nghe/);
    assert.ok(isFeinGreeting(text));
  }
  assert.equal(isFeinGreeting('Câu bất kỳ'), false);
});

test('the daily guest total holds even when every request has a new address', () => {
  process.env.ROLEFLIP_AI_GUEST_TOTAL_PER_DAY = '5';
  const noon = Date.parse('2026-01-10T05:00:00Z');
  for (let i = 0; i < 5; i++) reserveAiCall({ tier: 'guest', id: `ip-${i}` }, 'chat', noon);
  assert.throws(() => reserveAiCall({ tier: 'guest', id: 'ip-new' }, 'chat', noon), refused);
  reserveAiCall({ tier: 'user', id: 'student' }, 'chat', noon); // guests cannot use up the students' share
  reserveAiCall({ tier: 'guest', id: 'ip-new' }, 'chat', Date.parse('2026-01-10T17:00:01Z')); // 00:00 in Vietnam
});

test('one guest is held to a daily share', () => {
  process.env.ROLEFLIP_AI_GUEST_PER_DAY = '3';
  const start = Date.parse('2026-02-10T05:00:00Z');
  for (let i = 0; i < 3; i++) reserveAiCall({ tier: 'guest', id: 'a' }, 'chat', start + i * 120_000);
  assert.throws(() => reserveAiCall({ tier: 'guest', id: 'a' }, 'chat', start + 600_000), refused);
  reserveAiCall({ tier: 'guest', id: 'b' }, 'chat', start + 600_000);
});
