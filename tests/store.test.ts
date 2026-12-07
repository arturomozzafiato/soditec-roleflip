import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { demo } from '../lib/demo';
import { finalStatus, sampleCohort, summarize } from '../lib/reports';
import {
  AppError,
  finishSession,
  getLesson,
  getSession,
  listFinished,
  listRecentSessions,
  publicLesson,
  recordTurn,
  reviewSession,
  saveLesson,
  startSession,
} from '../lib/store';
import type { Status, Turn } from '../lib/types';

const [first, second] = demo.checkpoints;
const makeTurn = (
  checkpointId: string,
  status: Status = 'understood',
  answer = 'Tôi đã giải thích.',
): Turn => ({
  checkpointId,
  answer,
  evaluation: {
    status,
    feedback: 'Hãy xem lại đoạn này.',
    evidence: 'Đoạn lời giảng.',
    engine: 'local',
  },
});
function rejectsWith(status: number) {
  return (e: unknown) => e instanceof AppError && e.status === status;
}
function completed(owner: string, name = 'Minh') {
  let session = startSession(demo.id, name, owner);
  for (const cp of demo.checkpoints) {

    session = recordTurn(owner, session.id, randomUUID(), makeTurn(cp.id), session.turns.length);
  }
  return finishSession(session.id, owner);
}

const cases: Record<string, () => void> = {
  'learner view omits answer keys, corrections and private rubrics'() {
    const lesson = structuredClone(demo);
    lesson.checkpoints[0].note = 'Teacher-only scoring rubric';
    const serialized = JSON.stringify(publicLesson(lesson));
    for (const key of ['Teacher-only scoring rubric', 'correctIndex', 'fallacy', 'explanation'])
      assert.ok(!serialized.includes(key), key);
    assert.deepEqual(publicLesson(lesson).checkpoints[2].choices, demo.checkpoints[2].choices);
  },
  'retrying an answer is idempotent and a reused key cannot replace its payload'() {
    const owner = 'browser-a';
    const session = startSession(demo.id, 'Minh', owner);
    const turn = makeTurn(first.id, 'developing');
    const initial = recordTurn(owner, session.id, 'request-1', turn, 0);
    assert.deepEqual(recordTurn(owner, session.id, 'request-1', turn, 0), initial);
    assert.throws(
      () => recordTurn(owner, session.id, 'request-1', { ...turn, answer: 'Sửa nội dung.' }, 1),
      rejectsWith(409),
    );
    assert.throws(
      () => recordTurn(owner, session.id, 'request-1', makeTurn(second.id), 1),
      rejectsWith(409),
    );
    assert.throws(
      () => recordTurn('different-browser', session.id, 'request-1', turn, 0),
      rejectsWith(404),
    );
    assert.deepEqual(getSession(session.id, owner), initial);
  },
  'order, unlimited retries until a pass, stale submissions and finish conditions are enforced atomically'() {
    const owner = 'browser-a';
    const session = startSession(demo.id, 'An', owner);
    assert.throws(
      () => recordTurn(owner, session.id, 'early', makeTurn(second.id), 0),
      rejectsWith(409),
    );
    assert.throws(() => finishSession(session.id, owner), rejectsWith(409));
    recordTurn(owner, session.id, 'first', makeTurn(first.id, 'rephrase'), 0);
    assert.throws(
      () => recordTurn(owner, session.id, 'lost-race', makeTurn(first.id), 0),
      rejectsWith(409),
    );
    const seen = recordTurn(owner, session.id, 'second', makeTurn(first.id, 'developing'), 1);
    assert.deepEqual(seen.completed, []);
    const passed = recordTurn(owner, session.id, 'third', makeTurn(first.id), 2);
    assert.deepEqual(passed.completed,[first.id]);
    assert.deepEqual(listFinished(demo.id), []);
    let progress = passed;
    for (const cp of demo.checkpoints.slice(1))
      progress = recordTurn(owner, session.id, randomUUID(), makeTurn(cp.id), progress.turns.length);
    const finished = finishSession(session.id, owner);
    assert.equal(finished.turns.length, 5);
    assert.ok(finished.finishedAt);
    assert.deepEqual(finishSession(session.id, owner), finished);
    assert.throws(() => recordTurn(owner, session.id, 'late', makeTurn(second.id), 4), rejectsWith(409));
  },
  'report denominators use the latest completed attempt per browser within a single lesson'() {
    const a1 = completed('browser-a');
    const a2 = completed('browser-a', 'Tên hiển thị mới');
    const b = completed('browser-b'); // This pupil shares a display name with the first one.
    startSession(demo.id, 'Lượt chưa xong', 'browser-a');
    startSession(demo.id, 'Khách', 'browser-c');
    const other = { ...structuredClone(demo), id: 'another-lesson' };
    saveLesson(other, true);
    let foreign = startSession(other.id, 'Minh', 'browser-d');
    for (const cp of other.checkpoints) {
      foreign = recordTurn('browser-d', foreign.id, randomUUID(), makeTurn(cp.id), foreign.turns.length);
    }
    finishSession(foreign.id, 'browser-d');
    assert.ok(listRecentSessions('browser-a').every((s) => s.lessonId === demo.id));
    const allReports = listFinished(demo.id);
    assert.deepEqual(new Set(allReports.map((s) => s.id)), new Set([a1.id, a2.id, b.id]));
    const actual = listFinished(demo.id, true);
    assert.deepEqual(new Set(actual.map((s) => s.id)), new Set([a2.id, b.id]));
    assert.equal(
      actual.some((s) => s.id === a1.id),
      false,
    );
    const overview = summarize(demo, actual);
    assert.equal(overview.count, 2);
    for (const row of overview.rows)
      assert.deepEqual(row.counts, { understood: 2, developing: 0, rephrase: 0 });
  },
  'teacher judgments change the overview and retain the original explanation'() {
    const session = completed('browser-a');
    const pending = startSession(demo.id, 'Chưa học xong', 'browser-b');
    assert.throws(
      () => reviewSession(pending.id, first.id, { status: 'developing', note: 'Cần ôn tập.' }),
      rejectsWith(400),
    );
    const revised = reviewSession(session.id, second.id, {
      status: 'rephrase',
      note: 'Cho ví dụ bằng lời riêng.',
    });
    assert.equal(finalStatus(revised, second.id), 'rephrase');
    assert.deepEqual(revised.turns, session.turns);
    let [weakest] = summarize(demo, listFinished(demo.id)).rows;
    assert.equal(weakest.id, second.id);
    assert.equal(weakest.counts.rephrase, 1);
    assert.equal(weakest.gaps, 1);
    reviewSession(session.id, second.id, { status: 'understood', note: 'Học viên đã nêu được lý do.' });
    assert.ok(summarize(demo, listFinished(demo.id)).rows.every((row) => row.gaps === 0));
  },
  'sample reports never enter the live lesson cohort or its denominator'() {
    const sample = sampleCohort();
    assert.equal(sample.length, 25);
    assert.equal(new Set(sample.map((s) => s.id)).size, 25);
    assert.equal(summarize(demo, sample).count, 25);
    assert.deepEqual(listFinished(demo.id), []);
    assert.deepEqual(
      summarize(demo, []).rows.map((row) => row.gaps),
      [0, 0, 0],
    );
    const real = completed('browser-a');
    assert.deepEqual(
      listFinished(demo.id).map((s) => s.id),
      [real.id],
    );
    assert.equal(
      sampleCohort().some((s) => s.id === real.id),
      false,
    );
    assert.throws(() => getSession(sample[0].id), rejectsWith(404));
  },
  'draft conflicts preserve the saved edit and published lessons are immutable'() {
    const lesson = { ...structuredClone(demo), id: 'teacher-draft', published: false };
    saveLesson(lesson, true);
    assert.throws(() => startSession(lesson.id, 'Minh', 'browser-a'), rejectsWith(404));
    const left = getLesson(lesson.id);
    const right = getLesson(lesson.id);
    left.title = 'Bản mới hơn';
    saveLesson(left, false);
    right.title = 'Bản cũ trong tab khác';
    assert.throws(() => saveLesson(right, false), rejectsWith(409));
    assert.equal(right.revision, 1);
    assert.throws(() => saveLesson(right, false), rejectsWith(409));
    assert.equal(getLesson(lesson.id).title, left.title);
    const published = saveLesson({ ...getLesson(lesson.id), published: true }, false);
    assert.throws(() => saveLesson({ ...published, published: false }, false), rejectsWith(409));
    assert.equal(getLesson(lesson.id).published, true);
    assert.equal(startSession(lesson.id, 'Minh', 'browser-a').lessonId, lesson.id);
  },
};

// Each child exits before its SQLite files are removed (including on Windows).
// The application keeps its connection open for the lifetime of the process.
const caseIndex = process.argv.indexOf('--store-case');
if (caseIndex !== -1) {
  const selected = cases[process.argv[caseIndex + 1]];
  assert.ok(selected, 'Unknown store test');
  selected();
} else {
  for (const title of Object.keys(cases))
    test(title, () => {
      const folder = mkdtempSync(join(tmpdir(), 'roleflip-store-test-'));
      try {
        const result = spawnSync(
          process.execPath,
          ['--import', 'tsx', fileURLToPath(import.meta.url), '--store-case', title],
          {
            env: { ...process.env, ROLEFLIP_DATA_DIR: folder },
            encoding: 'utf8',
            windowsHide: true,
            timeout: 15_000,
          },
        );
        if (result.error) throw result.error;
        assert.equal(result.status, 0, result.stderr + result.stdout);
      } finally {
        assert.equal(dirname(resolve(folder)), resolve(tmpdir()));
        rmSync(folder, { recursive: true, force: true });
      }
    });
}
