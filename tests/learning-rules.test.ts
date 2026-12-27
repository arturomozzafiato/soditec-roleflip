import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, test } from 'node:test';
import { findAnnotatedLine } from '../components/WhiteboardStage';
import { signInErrorCode, signInErrorMessage } from '../lib/auth-errors';
import { demo } from '../lib/demo';
import { AiQuotaUsedUp, reserveAiCall } from '../lib/ai-quota';
import { evaluateTurn, turnAiNeed } from '../lib/fein';
import { masteryOf, waitingCount } from '../lib/types';
import { FEIN_GPU_TTS_PROTOCOL, feinGpuSpeech } from '../lib/fein-gpu-tts';
import { isWebCommand } from '../lib/fein-web-agent';
import { safeNextPath } from '../lib/next-path';
import { summarize } from '../lib/reports';
import {
  AppError,
  closeDbForRestore,
  computePersonalReportMetrics,
  finishSession,
  generateOverview,
  getLesson,
  recordTurn,
  reviewSession,
  savedOverview,
  saveLesson,
  saveOverview,
  saveTeacherEditedLesson,
  startSession,
} from '../lib/store';
import { createNotification, listNotificationsFor, markNotificationsRead } from '../lib/users';
import { requireRecordedVoice } from '../lib/validation';
import { vbeeAudio } from '../lib/vbee';

const dataDir = mkdtempSync(join(tmpdir(), 'roleflip-learning-'));
process.env.ROLEFLIP_DATA_DIR = dataDir;
const settings = ['CUSTOM_TTS_URL', 'CUSTOM_TTS_URLS', 'CUSTOM_TTS_CONCURRENCY', 'ROLEFLIP_FORCE_LOCAL_TTS', 'VBEE_APP_ID', 'VBEE_API_TOKEN'];
const original = Object.fromEntries(settings.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of settings) {
    if (original[k] === undefined) delete process.env[k];
    else process.env[k] = original[k];
  }
});
after(() => {
  closeDbForRestore();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function finishDemo(owner: string) {
  let session = startSession(demo.id, owner, owner);
  for (const cp of demo.checkpoints) {
    session = recordTurn(
      owner,
      session.id,
      randomUUID(),
      { checkpointId: cp.id, answer: 'Đã giải thích.', evaluation: { status: 'understood', feedback: '', evidence: '', engine: 'local' } },
      session.turns.length,
    );
  }
  return finishSession(session.id, owner);
}

test('opening a lesson twice before answering does not leave an empty attempt behind', () => {
  const first = startSession(demo.id, 'An', 'reuse');
  const again = startSession(demo.id, 'An Nguyễn', 'reuse');
  assert.equal(again.id, first.id);
  assert.equal(again.name, 'An Nguyễn');
  assert.notEqual(startSession(demo.id, 'An', 'someone-else').id, first.id);
  const done = finishDemo('reuse');
  assert.equal(done.id, first.id);
  assert.notEqual(startSession(demo.id, 'An', 'reuse').id, first.id, 'a finished attempt is never reopened');
});

test('comments about an outdated class summary do not bring it back', () => {
  finishDemo('overview-1');
  const base = generateOverview(demo.id, false);
  const enriched = { ...base, aiInsight: 'Lớp nắm tốt.' } as unknown as typeof base;
  assert.equal(saveOverview(demo.id, false, base, enriched), true);
  assert.deepEqual(savedOverview(demo.id, false), enriched);

  const older = generateOverview(demo.id, false);
  finishDemo('overview-2');
  assert.equal(saveOverview(demo.id, false, older, enriched), false);
  assert.equal(savedOverview(demo.id, false), null);
  assert.equal(generateOverview(demo.id, false).count, older.count + 1);
});

test('an edit made from an old copy of a published lesson is refused', () => {
  saveLesson({ ...structuredClone(demo), id: 'stale-edit', published: true }, true);
  const mine = structuredClone(getLesson('stale-edit'));
  const theirs = structuredClone(mine);
  saveTeacherEditedLesson({ ...theirs, title: 'Bản mới hơn' });
  assert.throws(
    () => saveTeacherEditedLesson({ ...mine, title: 'Bản cũ' }),
    (e: unknown) => e instanceof AppError && e.status === 409,
  );
  assert.equal(getLesson('stale-edit').title, 'Bản mới hơn');
});

test('a lecture whose voice is still the silent placeholder cannot be published', () => {
  const lesson = { ...structuredClone(demo), video: { kind: 'whiteboard' as const, src: '/api/media/seed-60s.mp3' } };
  assert.throws(() => requireRecordedVoice(lesson), AppError);
  requireRecordedVoice({ ...lesson, video: { kind: 'whiteboard', src: `/api/media/${randomUUID()}.mp3` } });
});

test('a question with a stored key is marked without AI', () => {
  const [open, , choice] = demo.checkpoints;
  assert.equal(turnAiNeed(choice), 'none');
  assert.notEqual(turnAiNeed(open), 'none');
});

test('each person has their own notifications and their own read marks', () => {
  const mine = createNotification({ userId: 'u1', title: 'Của tôi', body: '', href: '/' });
  createNotification({ userId: 'u2', title: 'Của bạn', body: '', href: '/' });
  const shared = createNotification({ userId: 'teacher:broadcast', title: 'Chung', body: '', href: '/' });
  const titles = (user: string | null, teacher: boolean) => listNotificationsFor(user, teacher).map((n) => n.title).sort();
  assert.deepEqual(titles('u1', false), ['Của tôi']);
  assert.deepEqual(titles('u1', true), ['Chung', 'Của tôi']);
  assert.deepEqual(titles(null, false), []);

  const read = (user: string | null, teacher: boolean, id: string) =>
    listNotificationsFor(user, teacher).find((n) => n.id === id)?.read;
  markNotificationsRead('u2', false, mine.id);
  assert.equal(read('u1', false, mine.id), false, 'nobody else can mark it');
  markNotificationsRead('u1', true);
  assert.equal(read('u1', true, mine.id), true);
  assert.equal(read('u1', true, shared.id), true);
  assert.equal(read('u2', true, shared.id), false, 'one lecturer reading it does not hide it from another');
});

test('Fein obeys orders to the website and leaves questions and explanations alone', () => {
  for (const order of ['mở trang chủ', 'Fein ơi, mở giúp mình trang khóa học', 'khóa học', 'cuộn xuống cuối trang', 'quay lại'])
    assert.equal(isWebCommand(order), true, order);
  for (const talk of [
    '',
    'Trung vị là gì?',
    'Mở ngoặc trong công thức này để làm gì, tại sao?',
    'Ta cộng tất cả lại rồi chia đều cho số người trong nhóm',
    'Trang chủ của khóa học khác nhau thế nào?',
  ])
    assert.equal(isWebCommand(talk), false, talk);
});

test('the sign-in page shows only its own words, and returns only to this site', () => {
  assert.equal(signInErrorCode(new AppError('Hết hạn', 400)), 'expired');
  assert.equal(signInErrorCode(new AppError('Email chưa xác minh', 401)), 'unverified');
  assert.equal(signInErrorCode(new Error('secret detail')), 'failed');
  assert.equal(signInErrorCode(undefined), 'failed');
  assert.equal(signInErrorMessage(null), '');
  for (const text of ['Gọi ngay 0900 000 000 để mở khoá', 'toString', '__proto__'])
    assert.equal(signInErrorMessage(text), signInErrorMessage('failed'));
  assert.equal(safeNextPath('/learn/abc?t=1#x'), '/learn/abc?t=1#x');
  for (const away of ['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'learn', null])
    assert.equal(safeNextPath(away), null);
});

test("Fein's note finds its line on the board, and no line when there is none", () => {
  const text = (...lines: string[]) => ({ kind: 'text', lines }) as unknown as Parameters<typeof findAnnotatedLine>[0][number];
  const ops = [text('Định nghĩa'), text('• Trung vị là số', 'đứng giữa')];
  assert.equal(findAnnotatedLine(ops, 'trung vị là số đứng giữa'), ops[1]);
  assert.equal(findAnnotatedLine(ops, 'phương sai'), null);
  assert.equal(findAnnotatedLine(ops, '  '), null);
  assert.equal(findAnnotatedLine(ops, undefined), null);
});

test('someone talking to Fein is served before lectures that are waiting', async (t) => {
  Object.assign(process.env, { CUSTOM_TTS_URL: 'http://gpu.invalid', CUSTOM_TTS_CONCURRENCY: '1' });
  delete process.env.CUSTOM_TTS_URLS;
  delete process.env.ROLEFLIP_FORCE_LOCAL_TTS;
  const order: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    order.push(JSON.parse(String(init.body)).response_format + order.length);
    await new Promise((r) => setTimeout(r, 5));
    return new Response(new Uint8Array(400), {
      headers: { 'X-Fein-Voice-Id': 'linh', 'X-Fein-Voice-Verification': FEIN_GPU_TTS_PROTOCOL },
    });
  });
  await Promise.all([
    feinGpuSpeech('Bài giảng thứ nhất'),
    feinGpuSpeech('Bài giảng thứ hai'),
    feinGpuSpeech('Bài giảng thứ ba'),
    feinGpuSpeech('Chào bạn', { format: 'wav' }),
  ]);
  assert.deepEqual(order, ['mp30', 'wav1', 'mp32', 'mp33']);
});

test('VBee is asked again after a lost connection, but not after the listener has left', async (t) => {
  Object.assign(process.env, { VBEE_APP_ID: 'unit-test', VBEE_API_TOKEN: 'unit-test' });
  delete process.env.CUSTOM_TTS_URL;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) throw new TypeError('fetch failed');
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  const res = await vbeeAudio('Xin chào.', new AbortController().signal, undefined, { skipAiPronunciation: true });
  assert.equal((await res.arrayBuffer()).byteLength, 3);
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(vbeeAudio('Xin chào.', AbortSignal.abort(), undefined, { skipAiPronunciation: true }));
  assert.ok(calls <= 1);
});

test('an unjudged answer opens the next part but counts neither for nor against the learner', () => {
  const owner = 'unmarked';
  const firstCp = demo.checkpoints[0].id;
  let session = startSession(demo.id, 'Chi', owner);
  for (const cp of demo.checkpoints) {
    const unmarked = cp.id === firstCp;
    session = recordTurn(
      owner,
      session.id,
      randomUUID(),
      {
        checkpointId: cp.id,
        answer: 'Phần giải thích của học viên.',
        evaluation: {
          status: unmarked ? 'developing' : 'understood',
          ...(unmarked ? { unmarked } : {}),
          feedback: '',
          evidence: '',
          engine: 'local',
        },
      },
      session.turns.length,
    );
  }
  const done = finishSession(session.id, owner);
  const lesson = getLesson(demo.id);
  const firstRow = (s: typeof done) => summarize(lesson, [s]).rows.find((r) => r.id === firstCp)!;
  assert.equal(computePersonalReportMetrics(lesson, done).masteryScore, 100);
  assert.deepEqual(firstRow(done).counts, { understood: 0, developing: 0, rephrase: 0 });
  assert.equal(firstRow(done).gaps, 0);
  const reviewed = reviewSession(done.id, firstCp, { status: 'developing', note: 'Cần nói rõ hơn.' });
  assert.ok(computePersonalReportMetrics(lesson, reviewed).masteryScore! < 100, 'the lecturer decides');
  const nobodyJudged = {
    ...done,
    turns: done.turns.map((t) => ({ ...t, evaluation: { ...t.evaluation, unmarked: true } })),
  };
  assert.equal(computePersonalReportMetrics(lesson, nobodyJudged).masteryScore, null, 'no score is made up');
  assert.equal(firstRow(reviewed).gaps, 1);

  // Before the lesson is finished there is no report yet, and lecturers already see the learner in their list.
  const count = demo.checkpoints.length;
  assert.equal(masteryOf({ ...nobodyJudged, personalReport: undefined }, count), null);
  assert.equal(masteryOf({ ...done, personalReport: undefined }, count), 100);
  assert.equal(waitingCount(done), 1);
  assert.equal(waitingCount(reviewed), 0);
});

test('only a used-up day opens the way around Fein, never asking too fast', () => {
  const now = Date.now();
  const caller = { tier: 'guest' as const, id: 'too-fast' };
  const refusal = (at: number) => {
    try {
      reserveAiCall(caller, 'chat', at);
    } catch (error) {
      return error;
    }
  };
  let fast: unknown;
  for (let i = 0; i < 9; i++) fast = refusal(now);
  assert.ok(fast instanceof AppError && !(fast instanceof AiQuotaUsedUp));
  let usedUp: unknown;
  for (let i = 1; i < 80 && !(usedUp instanceof AiQuotaUsedUp); i++) usedUp = refusal(now + i * 10_000);
  assert.ok(usedUp instanceof AiQuotaUsedUp && usedUp.status === 429);
});

test('a used-up AI quota keeps the explanation for the lecturer instead of locking the lesson', async () => {
  const lesson = { ...structuredClone(getLesson(demo.id)), id: 'quota-lesson' };
  const cp = { ...lesson.checkpoints[0], id: 'quota-cp', mode: 'teach' as const, choices: undefined };
  lesson.checkpoints = [cp];
  const answer = 'Em cộng mọi giá trị rồi chia đều để biết mức chung của cả nhóm bạn.';
  const first = await evaluateTurn(lesson, cp, answer, [], { useAi: false });
  assert.equal(first.unmarked, undefined);
  const prior = [{ checkpointId: cp.id, answer, evaluation: first }];
  const second = await evaluateTurn(lesson, cp, answer, prior, { useAi: false });
  assert.ok(second.unmarked || second.status === 'understood', 'the learner can go on');
});
