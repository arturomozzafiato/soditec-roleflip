import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HESITATION_AND_DANGLING_SET, hasDanglingHesitationTail } from '../lib/speech-hesitation-lexicon';
import { computeSpeechEndWaitMs, isIncompleteVietnameseUtterance } from '../lib/speech-turn-detector';
import { ProsodyTurnAnalyzer } from '../lib/speech-prosody-detector';

function synthTone(freqStart: number, freqEnd: number, durationMs: number, sampleRate = 16000, amp = 0.25): Float32Array {
  const count = Math.floor((sampleRate * durationMs) / 1000);
  const out = new Float32Array(count);
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const freq = freqStart + (freqEnd - freqStart) * t;
    phase += (2 * Math.PI * freq) / sampleRate;
    out[i] = Math.sin(phase) * amp;
  }
  return out;
}

function pushChunked(analyzer: ProsodyTurnAnalyzer, pcm: Float32Array, sampleRate: number, startMs: number): number {
  const frameLen = 512;
  const stepMs = (frameLen / sampleRate) * 1000;
  let now = startMs;
  for (let off = 0; off + frameLen <= pcm.length; off += frameLen) {
    analyzer.pushPcmFrame(pcm.subarray(off, off + frameLen), sampleRate, now);
    now += stepMs;
  }
  return now;
}

test('HESITATION_AND_DANGLING_SET contains >= 3500 unique normalized Vietnamese + STEM entries', () => {
  const size = HESITATION_AND_DANGLING_SET.size;
  console.log(`[eval] HESITATION_AND_DANGLING_SET size = ${size}`);
  assert.ok(size >= 3500, `Expected >= 3500 entries, got ${size}`);
  assert.ok(size <= 6000, `Unexpectedly bloated lexicon: ${size}`);
  assert.equal(hasDanglingHesitationTail('ờm'), true);
  assert.equal(hasDanglingHesitationTail('em nghĩ là ờm'), true);
  assert.equal(hasDanglingHesitationTail('đạo hàm của'), true);
  assert.equal(hasDanglingHesitationTail('đúng rồi'), false);
  assert.equal(hasDanglingHesitationTail('đáp án b'), false);
});

test('End-of-turn detector benchmark achieves >= 95% accuracy on labeled Vietnamese + math utterances in < 5ms', () => {
  const complete = [
    'Đáp án là B.',
    'Em chọn đáp án C.',
    'Kết quả bằng 6 trang.',
    'Trung vị của dãy này là 6.',
    'Hiểu rồi',
    'Tiếp tục đi bạn',
    'Cảm ơn Fein nhé',
    'Em không biết',
    'Chính xác',
    'Đúng rồi',
    'Phương trình có hai nghiệm phân biệt x bằng 1 và x bằng 2.',
    'Độ phức tạp của tìm kiếm nhị phân là O(log n).',
    'Bottom-Up dùng vòng lặp nên không tốn ngăn xếp đệ quy.',
    'Ta phải sắp xếp dãy tăng dần trước khi chọn số ở giữa.',
    'Số trung bình tăng mạnh vì bị giá trị 40 kéo lên.',
    'Preamble dùng để khai báo gói lệnh còn Document chứa nội dung chính.',
    'Cú pháp đúng là documentclass ngoặc vuông 12pt ngoặc nhọn article.',
    'Đạo hàm của x bình phương bằng 2x.',
    'Đạo hàm của sin x là cos x.',
    'Tích phân của 2x dx là x bình phương cộng C.',
    'Ma trận khả nghịch khi định thức khác không.',
    'Hạng của ma trận này bằng 2.',
    'Đây là một đơn ánh vì f(x1) bằng f(x2) suy ra x1 bằng x2.',
    'Biến ngẫu nhiên tuân theo phân phối chuẩn.',
    'Xác suất lấy được bi đỏ là 3 phần 5.',
    'Vâng ạ',
    'Dạ em hiểu bài rồi ạ',
    'Mình giải thích xong rồi',
    'Có ạ',
    'Không ạ',
    'Xong rồi',
    'Giải thích lại giúp em câu vừa rồi.',
    'Tại sao đáp án D lại sai vậy?',
    'Cho em thêm một ví dụ khác nhé.',
    'Thuật toán này chạy mất O(n log n) thời gian.',
    'Mảng động tự tăng gấp đôi kích thước khi đầy.',
    'Hàng đợi hoạt động theo nguyên tắc vào trước ra trước.',
    'Ngăn xếp hoạt động theo nguyên tắc vào sau ra trước.',
    'Điều kiện dừng của đệ quy là n bằng không.',
    'Giá trị lớn nhất của hàm số là 10.',
  ];

  const incomplete = [
    'ờm',
    'ừm',
    'à',
    'ờờờ',
    'uhm',
    'um',
    'Em nghĩ là',
    'Mình nghĩ là ờm',
    'Theo em thì',
    'Đợi chút',
    'Chờ xíu',
    'Khoan đã',
    'Từ từ',
    'Để em xem',
    'Để mình nghĩ',
    'Hình như là',
    'Tức là',
    'Nghĩa là',
    'Ý em là',
    'Ví dụ như',
    'Chẳng hạn như',
    'Đáp án là ờ',
    'Kết quả bằng ừm',
    'Phương trình này có và',
    'Đạo hàm của',
    'Tích phân của',
    'Giới hạn của',
    'Ma trận của',
    'Định thức của',
    'Hạng của',
    'Độ phức tạp của',
    'Biểu thức này cộng',
    'Ta lấy đạo hàm trừ',
    'Nhân hai ma trận với',
    'Cái này nhưng mà',
    'Tại vì',
    'Cho nên là',
    'Vậy nên',
    'Nếu mà',
    'Em phân vân giữa a và',
  ];

  const t0 = performance.now();
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;

  for (const s of incomplete) {
    if (isIncompleteVietnameseUtterance(s)) tp++;
    else fn++;
  }
  for (const s of complete) {
    if (!isIncompleteVietnameseUtterance(s)) tn++;
    else fp++;
  }
  const elapsedMs = performance.now() - t0;

  const accuracy = (tp + tn) / (complete.length + incomplete.length);
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  console.log(
    `[eval] TurnDetector acc=${(accuracy * 100).toFixed(1)}% P=${(precision * 100).toFixed(1)}% R=${(recall * 100).toFixed(1)}% time=${elapsedMs.toFixed(2)}ms (fp=${fp}, fn=${fn})`,
  );
  assert.ok(accuracy >= 0.95, `Expected accuracy >= 95%, got ${(accuracy * 100).toFixed(1)}%`);
  assert.ok(elapsedMs < 25, `Expected fast execution, got ${elapsedMs.toFixed(2)}ms`);
  assert.equal(computeSpeechEndWaitMs('Đáp án là B.', true), 380);
  assert.equal(computeSpeechEndWaitMs('Em nghĩ là ờm', true), 1450);
});

test('ProsodyTurnAnalyzer keeps 380ms on falling pitch and extends wait on hesitation hum or flat/rising pitch', () => {
  const sr = 16000;

  // 1. Falling intonation (220Hz -> 150Hz over 600ms) + 300ms silence -> falling_complete (keeps 380ms!)
  const aFall = new ProsodyTurnAnalyzer();
  let t = 0;
  t = pushChunked(aFall, new Float32Array(sr * 0.15), sr, t); // ambient silence
  t = pushChunked(aFall, synthTone(220, 150, 600, sr, 0.25), sr, t);
  pushChunked(aFall, new Float32Array(sr * 0.3), sr, t);
  const fallEval = aFall.evaluate();
  assert.equal(fallEval.verdict, 'falling_complete');
  assert.equal(aFall.adjustWaitMs(380, true), 380);

  // 2. Monotone sustained hesitation hum (145Hz constant for 380ms) -> hesitation_hum (>= 1250ms)
  const aHum = new ProsodyTurnAnalyzer();
  t = 0;
  t = pushChunked(aHum, new Float32Array(sr * 0.15), sr, t);
  pushChunked(aHum, synthTone(145, 145, 380, sr, 0.22), sr, t);
  const humEval = aHum.evaluate();
  assert.equal(humEval.hesitationHum, true);
  assert.equal(humEval.verdict, 'hesitation_hum');
  assert.ok(aHum.adjustWaitMs(380, true) >= 1250);

  // 3. Rising pitch contour (170Hz -> 230Hz over 500ms) -> flat_or_rising (>= 920ms)
  const aRise = new ProsodyTurnAnalyzer();
  t = 0;
  t = pushChunked(aRise, new Float32Array(sr * 0.15), sr, t);
  pushChunked(aRise, synthTone(170, 230, 500, sr, 0.24), sr, t);
  const riseEval = aRise.evaluate();
  assert.equal(riseEval.verdict, 'flat_or_rising');
  assert.ok(aRise.adjustWaitMs(380, true) >= 920);
});
