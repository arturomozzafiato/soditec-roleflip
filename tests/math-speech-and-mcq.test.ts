import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import sharedVectors from './fixtures/math-speech-vectors.json';
import { spellMathLettersVi, verbalizeSpecialTokens } from '../lib/speech-verbalizer';
import { normalizeBilingualCustomSpeech } from '../lib/vbee-pronunciation';
import { computeSpeechEndWaitMs } from '../lib/speech-turn-detector';
import { evaluateTurn } from '../lib/fein';
import type { Checkpoint, Lesson } from '../lib/types';

const originalFetch = globalThis.fetch;
const originalKey = process.env.GEMINI_API_KEY;
const originalAudience = process.env.ROLEFLIP_AUDIENCE;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
  if (originalAudience === undefined) delete process.env.ROLEFLIP_AUDIENCE;
  else process.env.ROLEFLIP_AUDIENCE = originalAudience;
});

test('MATH_LETTER_VI matches the exact required Vietnamese math pronunciation table', () => {
  const expected: Record<string, string> = {
    a: 'a',
    b: 'bê',
    c: 'xê',
    d: 'đê',
    e: 'e',
    f: 'ép',
    g: 'gờ',
    h: 'hát',
    i: 'i',
    j: 'di',
    k: 'ca',
    l: 'lờ',
    m: 'mờ',
    n: 'nờ',
    o: 'o',
    ô: 'ô',
    ơ: 'ơ',
    p: 'pê',
    q: 'quy',
    r: 'rờ',
    s: 'ét',
    t: 'tê',
    u: 'u',
    v: 'vê',
    w: 'đáp liu',
    x: 'ích',
    y: 'y',
    z: 'dét',
  };
  for (const [letter, spoken] of Object.entries(expected)) {
    assert.equal(spellMathLettersVi(letter), spoken, `Mismatch for letter ${letter}`);
  }
  assert.equal(verbalizeSpecialTokens('Xét tập hợp ℤ và biến w, h, k, o, ô, ơ, j, i, z.'), 'Xét tập hợp dét và biến đáp liu, hát, ca, o, ô, ơ, di, i, dét.');
});

test('verbalizer separates contiguous math characters like du and derivatives without mangling Vietnamese or English', () => {
  assert.equal(
    normalizeBilingualCustomSpeech('Đạo hàm của hàm số u là $\\frac{du}{dx}$'),
    'Đạo hàm của hàm số u là đê u trên đê ích',
  );
  assert.equal(
    normalizeBilingualCustomSpeech('Tính vi phân du khi hàm số $u = ax + b$'),
    'Tính vi phân đê u khi hàm số u bằng a ích cộng bê',
  );
  assert.equal(
    normalizeBilingualCustomSpeech('Áp dụng công thức $\\int u\\,dv = uv - \\int v\\,du$'),
    'Áp dụng công thức tích phân của u đê vê bằng u vê trừ tích phân của vê đê u',
  );
  assert.equal(
    normalizeBilingualCustomSpeech('Đạo hàm du/dx trong phương trình tuyến tính'),
    'Đạo hàm đê u trên đê ích trong phương trình tuyến tính',
  );
  // Keep Vietnamese word "du lịch" intact!
  const tourism = normalizeBilingualCustomSpeech('Chúng ta đi du lịch cuối tuần.');
  assert.match(tourism, /du lịch/);
  assert.doesNotMatch(tourism, /đê u/);
  // Keep English technical terms intact!
  const eng = normalizeBilingualCustomSpeech('Khái niệm Dynamic Programming và Eigenvalue rất quan trọng.');
  assert.match(eng, /Dynamic Programming/);
  assert.match(eng, /Eigenvalue/);
});

test('computeSpeechEndWaitMs extends wait for hesitation fillers without slowing complete sentences', () => {
  assert.equal(computeSpeechEndWaitMs('Đáp án là B.', true), 380);
  assert.equal(computeSpeechEndWaitMs('hiểu rồi', true), 380);
  assert.equal(computeSpeechEndWaitMs('ờm', true), 1450);
  assert.equal(computeSpeechEndWaitMs('Mình nghĩ là tức là', true), 1450);
  assert.equal(computeSpeechEndWaitMs('Đạo hàm của', true), 1450);
  assert.equal(computeSpeechEndWaitMs('để em xem', true), 1450);
});

const baseLesson: Lesson = {
  id: 'math-test-lesson',
  title: 'Đạo hàm cơ bản',
  description: 'Test',
  duration: 120,
  video: { kind: 'whiteboard', src: 'test.mp3' },
  published: true,
  updatedAt: '2026-12-22T00:00:00Z',
  revision: 1,
  slides: [],
  segments: [
    { start: 0, end: 20, text: 'Đạo hàm của $x^n$ là $n x^{n-1}$.' },
  ],
  checkpoints: [],
};

test('MCQ evaluateTurn uses pre-authored choiceExplanations for wrong and right answers', async () => {
  const cp: Checkpoint = {
    id: 'cp-mcq-1',
    at: 20,
    reviewStart: 0,
    mode: 'apply',
    title: 'Đạo hàm $x^3$',
    prompt: 'Đạo hàm của $x^3$ là gì?',
    note: '',
    choices: ['$3x^2$', '$x^2$', '$3x^3$', '$2x^3$'],
    correctIndex: 0,
    explanation: 'Áp dụng quy tắc $(x^n)\' = nx^{n-1}$ với $n=3$.',
    choiceExplanations: [
      'áp dụng đúng $(x^3)\' = 3x^{3-1} = 3x^2$.',
      'bị thiếu hệ số $3$ đứng trước.',
      'chưa giảm số mũ đi $1$.',
      'lấy sai cả hệ số lẫn số mũ.',
    ],
  };

  const wrongRes = await evaluateTurn(baseLesson, cp, '$x^2$', []);
  assert.equal(wrongRes.status, 'developing');
  assert.match(wrongRes.feedback, /Phương án B/);
  assert.match(wrongRes.feedback, /thiếu hệ số/);

  const rightRes = await evaluateTurn(baseLesson, cp, '$3x^2$', []);
  assert.equal(rightRes.status, 'understood');
  assert.match(rightRes.feedback, /Đáp án A đúng/);
  assert.match(rightRes.feedback, /• B:/);
  assert.match(rightRes.feedback, /• C:/);
  assert.match(rightRes.feedback, /• D:/);
});

test('MCQ evaluateTurn asks Gemini to explain why wrong or why all 3 other options are wrong when not pre-authored', async () => {
  process.env.GEMINI_API_KEY = 'test-only';
  process.env.ROLEFLIP_AUDIENCE = 'adults';

  const cp: Checkpoint = {
    id: 'cp-mcq-2',
    at: 20,
    reviewStart: 0,
    mode: 'apply',
    title: 'Đạo hàm $x^2$',
    prompt: 'Đạo hàm của $x^2$ là gì?',
    note: '',
    choices: ['$2x$', '$x$', '$2x^2$', '$x^3$'],
    correctIndex: 0,
    explanation: 'Theo quy tắc lũy thừa.',
  };

  globalThis.fetch = async () =>
    Response.json({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ text: JSON.stringify({ wrongReason: 'Bạn quên nhân hệ số $2$ xuống trước.' }) }],
          },
        },
      ],
    });
  const wrongRes = await evaluateTurn(baseLesson, cp, '$x$', []);
  assert.equal(wrongRes.status, 'developing');
  assert.equal(wrongRes.engine, 'gemini');
  assert.match(wrongRes.feedback, /quên nhân hệ số/);

  globalThis.fetch = async () =>
    Response.json({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [
              {
                text: JSON.stringify({
                  correctReason: 'Đưa mũ $2$ ra trước và giảm mũ đi $1$ được $2x$.',
                  wrongOptions: [
                    { index: 1, reason: 'Thiếu hệ số $2$.' },
                    { index: 2, reason: 'Chưa giảm số mũ đi $1$.' },
                    { index: 3, reason: 'Nhầm sang công thức nguyên hàm tăng mũ.' },
                  ],
                }),
              },
            ],
          },
        },
      ],
    });
  const rightRes = await evaluateTurn(baseLesson, cp, '$2x$', []);
  assert.equal(rightRes.status, 'understood');
  assert.equal(rightRes.engine, 'gemini');
  assert.match(rightRes.feedback, /Đáp án A:/);
  assert.match(rightRes.feedback, /• B: Thiếu hệ số/);
  assert.match(rightRes.feedback, /• C: Chưa giảm số mũ/);
  assert.match(rightRes.feedback, /• D: Nhầm sang công thức nguyên hàm/);
});

test('All shared TS/Python math-speech vectors pass identically on TypeScript verbalizer', () => {
  for (const vec of sharedVectors) {
    const out = normalizeBilingualCustomSpeech(vec.input).toLowerCase();
    for (const needle of vec.mustContain) {
      assert.ok(
        out.includes(needle.toLowerCase()),
        `[${vec.name}] Expected "${out}" to contain "${needle}"`,
      );
    }
    if ('mustNotContain' in vec && Array.isArray(vec.mustNotContain)) {
      for (const bad of vec.mustNotContain) {
        assert.ok(
          !out.includes(bad.toLowerCase()),
          `[${vec.name}] Expected "${out}" NOT to contain "${bad}"`,
        );
      }
    }
  }
});
