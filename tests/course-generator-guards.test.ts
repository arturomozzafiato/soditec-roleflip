import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanChoices,
  hasLikelyUnaccentedVietnamese,
  repairCheckpoints,
  signCourseWorkerToken,
  verifyCourseWorkerToken,
} from '../lib/course-generator';
import { remapCheckpoints } from '../lib/checkpoint-timeline';
import { buildSilentMp3Frames, hasUniformMp3Format, inspectAndCleanMp3 } from '../lib/mp3-utils';
import { ensureSeekableMp3 } from '../lib/mp3-xing';
import { normalizeBilingualCustomSpeech } from '../lib/vbee-pronunciation';
import { buildInteractiveWhiteboardLesson, CourseLectureDurationError, isCourseLectureDuration } from '../lib/whiteboard-video';

test('hasLikelyUnaccentedVietnamese detects unaccented Vietnamese text', () => {
  assert.equal(
    hasLikelyUnaccentedVietnamese(
      'Chuong trinh giang day phuong phap tinh toan va thuat toan trong khoa hoc may tinh',
    ),
    true,
  );
});

test('hasLikelyUnaccentedVietnamese accepts properly accented Vietnamese with native English terms', () => {
  assert.equal(
    hasLikelyUnaccentedVietnamese(
      'Trong thuật toán Dynamic Programming, ta lưu kết quả vào cache để tối ưu Time Complexity.',
    ),
    false,
  );
});

test('signCourseWorkerToken and verifyCourseWorkerToken validate HMAC tokens per jobId', () => {
  const now = Date.now();
  const token = signCourseWorkerToken('job-abc-123', now);
  assert.equal(verifyCourseWorkerToken('job-abc-123', token, now + 1000), true);
  assert.equal(verifyCourseWorkerToken('job-other', token, now + 1000), false);
  assert.equal(verifyCourseWorkerToken('job-abc-123', token + 'x', now + 1000), false);
  assert.equal(verifyCourseWorkerToken('job-abc-123', null, now + 1000), false);
  assert.equal(verifyCourseWorkerToken('job-abc-123', token, now + 11 * 60_000), false);
});

test('Vietnamese narration reads Roman numerals in course and chapter names', () => {
  assert.equal(normalizeBilingualCustomSpeech('Giải tích I'), 'Giải tích một');
  assert.equal(normalizeBilingualCustomSpeech('Đại số Ⅱ, chương XIV.'), 'Đại số hai, chương mười bốn.');
  assert.equal(normalizeBilingualCustomSpeech('I love Calculus II.'), 'i love Calculus two.');
});

test('course duration uses rendered audio and rejects a short track before saving media', async () => {
  assert.equal(isCourseLectureDuration(359.99), false);
  assert.equal(isCourseLectureDuration(360), true);
  assert.equal(isCourseLectureDuration(1800), true);
  assert.equal(isCourseLectureDuration(1800.01), false);
  process.env.ROLEFLIP_FORCE_LOCAL_TTS = '1';
  try {
    await assert.rejects(buildInteractiveWhiteboardLesson({
      boards: [{ title: 'Giới hạn', kind: 'theory', layout: 'notes', steps: [
        { narration: 'Đây là bài giảng về giới hạn.', action: { type: 'write', text: 'Giới hạn' } },
      ] }],
    }, { requireCourseDuration: true }), CourseLectureDurationError);
  } finally {
    delete process.env.ROLEFLIP_FORCE_LOCAL_TTS;
  }
});

test('repairCheckpoints fixes out-of-order, duplicate, out-of-range, and missing-field checkpoints', () => {
  const boards = [
    { kind: 'theory' as const, title: 'T1', layout: 'notes' as const, steps: [{ narration: 'a', action: { type: 'write' as const, text: 'a' } }] },
    { kind: 'theory' as const, title: 'T2', layout: 'notes' as const, steps: [{ narration: 'b', action: { type: 'write' as const, text: 'b' } }] },
    { kind: 'theory' as const, title: 'T3', layout: 'notes' as const, steps: [{ narration: 'c', action: { type: 'write' as const, text: 'c' } }] },
    { kind: 'example' as const, title: 'E1', layout: 'notes' as const, steps: [{ narration: 'd', action: { type: 'write' as const, text: 'd' } }] },
    { kind: 'summary' as const, title: 'S1', layout: 'notes' as const, steps: [{ narration: 'e', action: { type: 'write' as const, text: 'e' } }] },
  ];
  const repaired = repairCheckpoints([
    { afterBoardIndex: 9, mode: 'apply', title: '', prompt: '', note: '', choices: ['A', 'a', 'A', 'B', 'C'], correctIndex: 4 },
    { afterBoardIndex: 9, mode: 'trap', title: '', prompt: 'Bẫy?', note: '' },
    { afterBoardIndex: 4, mode: 'teach', title: 'Giải thích', prompt: 'Nêu lại?', note: 'OK' },
  ], boards, 'Định lý giá trị trung bình');

  assert.equal(repaired.length, 3);
  assert.ok(repaired[0].afterBoardIndex < repaired[1].afterBoardIndex);
  assert.ok(repaired[1].afterBoardIndex < repaired[2].afterBoardIndex);
  assert.ok(repaired.every((cp) => cp.afterBoardIndex >= 0 && cp.afterBoardIndex <= boards.length - 2));
  const apply = repaired.find((cp) => cp.mode === 'apply')!;
  assert.equal(boards[apply.afterBoardIndex].kind, 'example');
  assert.equal(apply.choices?.length, 4);
  assert.deepEqual(apply.choices, ['A', 'a', 'B', 'C']);
  assert.equal(apply.choices?.[apply.correctIndex!], 'C', 'Removing a repeated choice must not move the key');
  assert.equal(apply.choiceExplanations?.length, 4);
  const trap = repaired.find((cp) => cp.mode === 'trap')!;
  assert.ok(trap.fallacy && trap.explanation);
  assert.ok(['teach', 'trap', 'apply'].every((m) => repaired.some((cp) => cp.mode === m)));
});

test('a multiple-choice question without a usable key is never given an invented one', () => {
  assert.equal(cleanChoices({ choices: ['A', 'A'], correctIndex: 9 }), null);
  assert.equal(cleanChoices({ choices: ['A', 'B', 'C', 'D'] }), null);
  assert.equal(cleanChoices({ choices: ['Đúng', '', ' '], correctIndex: 0 }), null);
  const many = cleanChoices({ choices: ['a', 'b', 'c', 'd', 'e', 'f'], correctIndex: 5 });
  assert.deepEqual(many?.choices, ['a', 'b', 'c', 'f']);
  assert.equal(many?.correctIndex, 3);
});

test('questions stay at the same moment of the lecture when the voice is recorded again', () => {
  const before = { duration: 20, stepTimings: [{ start: 0, end: 5 }, { start: 5, end: 10 }, { start: 10, end: 20 }] };
  const after = { duration: 32, stepTimings: [{ start: 0, end: 10 }, { start: 10, end: 12 }, { start: 12, end: 32 }] };
  const question = { id: 'cp', mode: 'teach' as const, title: '', prompt: '', note: '' };
  const moved = remapCheckpoints(
    [{ ...question, at: 10, reviewStart: 5 }, { ...question, id: 'cp2', at: 15, reviewStart: 10 }],
    before,
    after,
  );
  assert.deepEqual(moved.map((c) => [c.at, c.reviewStart]), [[12, 10], [22, 12]]);
});

test('Vietnamese hyphenated words like véc-tơ and an-pha are never split as math subtraction', () => {
  const spoken = normalizeBilingualCustomSpeech('Tích vô hướng giữa véc-tơ đạo hàm và vector đơn vị, với góc an-pha và hiệu a-b.');
  assert.equal(spoken.includes('xê trừ tê'), false, `véc-tơ was mangled: ${spoken}`);
  assert.equal(spoken.includes('a trừ bê'), true, `a-b must still expand to a trừ bê: ${spoken}`);
});

test('ensureSeekableMp3 prepends valid Xing TOC for VBR MP3 and Info header for CBR MP3 without altering audio duration', () => {
  // Synthetic VBR MP3: 2s at 32kbps + 5s at 192kbps + 3s at 128kbps (MPEG-1, 44100Hz, Mono)
  const p1 = buildSilentMp3Frames(2.0, 44100, 3, 3, 32);
  const p2 = buildSilentMp3Frames(5.0, 44100, 3, 3, 192);
  const p3 = buildSilentMp3Frames(3.0, 44100, 3, 3, 128);
  const rawVbr = Buffer.concat([p1.bytes, p2.bytes, p3.bytes]);
  const expectedDur = p1.durationSeconds + p2.durationSeconds + p3.durationSeconds;

  const fixedVbr = ensureSeekableMp3(rawVbr);
  assert.equal(fixedVbr.addedHeader, true);
  assert.equal(fixedVbr.isVbr, true);
  assert.ok(Math.abs(fixedVbr.durationSeconds - expectedDur) < 0.05);
  assert.equal(Buffer.from(fixedVbr.bytes.subarray(21, 25)).toString('ascii'), 'Xing');
  assert.equal(hasUniformMp3Format(Buffer.from(fixedVbr.bytes)), true);
  const cleanedVbr = inspectAndCleanMp3(Buffer.from(fixedVbr.bytes));
  assert.ok(Math.abs(cleanedVbr.durationSeconds - expectedDur) < 0.05);

  // Calling ensureSeekableMp3 a second time is idempotent
  const secondPass = ensureSeekableMp3(fixedVbr.bytes);
  assert.equal(secondPass.addedHeader, false);

  // Synthetic CBR MP3: 4s at 192kbps -> Info tag at 192kbps
  const cbr = buildSilentMp3Frames(4.0, 44100, 3, 3, 192);
  const fixedCbr = ensureSeekableMp3(cbr.bytes);
  assert.equal(fixedCbr.addedHeader, true);
  assert.equal(fixedCbr.isVbr, false);
  assert.equal(Buffer.from(fixedCbr.bytes.subarray(21, 25)).toString('ascii'), 'Info');
  assert.equal(hasUniformMp3Format(Buffer.from(fixedCbr.bytes)), true);
  assert.equal(fixedCbr.bytes[2] >> 4, 11, 'CBR Info frame must match 192kbps bitrate index (11)');
});
