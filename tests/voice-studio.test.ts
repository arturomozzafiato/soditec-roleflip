import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.ROLEFLIP_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'roleflip-voice-test-'));
process.env.ROLEFLIP_R2_DB_SYNC = '0';

import {
  TARGET_SAMPLE_RATE,
  applyStudioHighPassFilter,
  classifyMicrophoneLabel,
  trimAndEncodeStudioWav48k,
} from '../lib/voice-dsp';
import {
  deleteCloudVoiceTake,
  getCloudVoiceTakeAudio,
  listCloudVoiceTakes,
  listCustomVoicePrompts,
  saveCloudVoiceTake,
  saveCustomVoicePrompts,
} from '../lib/voice-studio-store';
import { normalizeBilingualCustomSpeech } from '../lib/vbee-pronunciation';
import { signGlobalFeinTicket, verifyGlobalFeinTicket } from '../lib/fein-global-ticket';
import { INITIAL_VOICE_PROMPTS, VOICE_CATEGORY_META } from '../lib/voice-dataset-prompts';

test('normalizeBilingualCustomSpeech keeps English terms intact while expanding math symbols', () => {
  const out = normalizeBilingualCustomSpeech(
    'Trong Dynamic Programming, với x ∈ A ∪ B và độ phức tạp O(n log n) => tối ưu!',
  );
  assert.ok(out.includes('Dynamic Programming'));
  assert.ok(out.includes('thuộc'));
  assert.ok(out.includes('hợp'));
  assert.ok(out.includes('O of n log n'));
  assert.ok(out.includes('suy ra'));
});

test('signGlobalFeinTicket and verifyGlobalFeinTicket enforce text integrity and expiry', () => {
  const txt = 'Xin chào các bạn thành viên CLB SoDiTEC!';
  const ticket = signGlobalFeinTicket(txt);
  assert.equal(verifyGlobalFeinTicket(txt, ticket), true);
  assert.equal(verifyGlobalFeinTicket(txt + ' khác', ticket), false);
  const expired = signGlobalFeinTicket(txt, Date.now() - 1000);
  assert.equal(verifyGlobalFeinTicket(txt, expired), false);
});

test('classifyMicrophoneLabel detects Maono PD200X and warns on built-in/Bluetooth mics', () => {
  const pd200x = classifyMicrophoneLabel('Microphone (Maono PD200X Audio)');
  assert.equal(pd200x.isMaonoPd200x, true);
  assert.equal(pd200x.isExternalUsbOrPro, true);
  assert.equal(pd200x.isBuiltInOrBluetoothWarning, false);

  const laptop = classifyMicrophoneLabel('Microphone Array (Realtek(R) Audio)');
  assert.equal(laptop.isMaonoPd200x, false);
  assert.equal(laptop.isBuiltInOrBluetoothWarning, true);

  const airpods = classifyMicrophoneLabel('AirPods Pro Hands-Free AG Audio');
  assert.equal(airpods.isBuiltInOrBluetoothWarning, true);
});

test('applyStudioHighPassFilter removes DC bias and 30Hz desk rumble while preserving 220Hz vocal tone', () => {
  const sr = TARGET_SAMPLE_RATE;
  const len = sr; // 1.0 second
  const rumble30 = new Float32Array(len);
  const voice220 = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    rumble30[i] = 0.25 + 0.5 * Math.sin(2 * Math.PI * 30 * t);
    voice220[i] = 0.25 + 0.5 * Math.sin(2 * Math.PI * 220 * t);
  }

  const outRumble = applyStudioHighPassFilter(rumble30, sr, 75);
  const outVoice = applyStudioHighPassFilter(voice220, sr, 75);

  const rmsTail = (buf: Float32Array) => {
    let sq = 0;
    const start = Math.floor(buf.length * 0.2);
    for (let i = start; i < buf.length; i++) sq += buf[i] * buf[i];
    return Math.sqrt(sq / (buf.length - start));
  };

  // 30Hz rumble attenuated strongly (> 80% reduction), 220Hz voice preserved (> 95%)
  assert.ok(rmsTail(outRumble) < 0.08, `Expected 30Hz rumble attenuated, got ${rmsTail(outRumble)}`);
  assert.ok(rmsTail(outVoice) > 0.34, `Expected 220Hz voice preserved, got ${rmsTail(outVoice)}`);
});

test('trimAndEncodeStudioWav48k resamples 44.1kHz -> 48kHz, trims silence, and outputs RIFF WAVE', () => {
  const inSr = 44100;
  // 0.6s silence + 2.0s 180Hz voice + 0.6s silence = 3.2s raw -> ~2.3s trimmed
  const total = Math.floor(inSr * 3.2);
  const raw = new Float32Array(total);
  const vStart = Math.floor(inSr * 0.6);
  const vEnd = Math.floor(inSr * 2.6);
  for (let i = vStart; i < vEnd; i++) {
    raw[i] = 0.35 * Math.sin((2 * Math.PI * 180 * i) / inSr);
  }

  const encoded = trimAndEncodeStudioWav48k([raw], inSr, { enableHighPass75Hz: true });
  assert.equal(encoded.clipped, false);
  assert.ok(encoded.durationSec >= 2.15 && encoded.durationSec <= 2.45, `duration=${encoded.durationSec}`);

  const header = Buffer.from(encoded.wavBytes.subarray(0, 44));
  assert.equal(header.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(header.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(header.readUInt32LE(24), 48000);
  assert.equal(header.readUInt16LE(22), 1);
  assert.equal(header.readUInt16LE(34), 16);
});

test('voice-studio-store persists and retrieves takes & custom prompts cleanly', async () => {
  const sr = 48000;
  const sig = new Float32Array(sr * 2);
  for (let i = 0; i < sig.length; i++) {
    sig[i] = 0.4 * Math.sin((2 * Math.PI * 200 * i) / sr);
  }
  const encoded = trimAndEncodeStudioWav48k([sig], sr);

  saveCustomVoicePrompts([
    {
      id: 'bilingual_stem-pd200x01',
      category: 'bilingual_stem',
      text: 'Trong bài này chúng ta phân tích Eigenvalue và Eigenvector của ma trận đối xứng.',
    },
  ]);
  const prompts = listCustomVoicePrompts();
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].id, 'bilingual_stem-pd200x01');

  const saved = await saveCloudVoiceTake({
    promptId: 'bilingual_stem-pd200x01',
    category: 'bilingual_stem',
    text: prompts[0].text,
    durationSec: encoded.durationSec,
    peakDb: encoded.peakDb,
    rmsDb: encoded.rmsDb,
    noiseFloorDb: encoded.noiseFloorDb,
    clipped: false,
    sampleRate: 48000,
    deviceLabel: 'Microphone (Maono PD200X Audio)',
    wavBytes: Buffer.from(encoded.wavBytes),
  });
  assert.equal(saved.promptId, 'bilingual_stem-pd200x01');
  assert.equal(saved.deviceLabel, 'Microphone (Maono PD200X Audio)');

  const listed = listCloudVoiceTakes();
  assert.equal(listed.length, 1);

  const fetchedAudio = await getCloudVoiceTakeAudio('bilingual_stem-pd200x01');
  assert.ok(fetchedAudio && fetchedAudio.byteLength === encoded.wavBytes.byteLength);

  await deleteCloudVoiceTake('bilingual_stem-pd200x01');
  assert.equal(listCloudVoiceTakes().length, 0);
});

test('normalizeBilingualCustomSpeech expands 1000, MI1144E, MI1111, decimals, units, and acronyms cleanly', () => {
  const viOut = normalizeBilingualCustomSpeech(
    'Trong học phần MI1144E và MI1111 của CLB SoDiTEC, hơn 1000 sinh viên thực hành với 6.000 giờ chuẩn 48kHz đạt 99.5% cùng AI trên GPU L4!',
  );
  assert.ok(viOut.includes('em ai một một bốn bốn i'), `got: ${viOut}`);
  assert.ok(viOut.includes('em ai một một một một'), `got: ${viOut}`);
  assert.ok(viOut.includes('một nghìn'), `got: ${viOut}`);
  assert.ok(viOut.includes('sáu nghìn'), `got: ${viOut}`);
  assert.ok(viOut.includes('bốn mươi tám ki lô héc'), `got: ${viOut}`);
  assert.ok(viOut.includes('chín mươi chín phẩy năm phần trăm'), `got: ${viOut}`);
  assert.ok(viOut.includes('câu lạc bộ'), `got: ${viOut}`);
  assert.ok(viOut.includes('ây ai'), `got: ${viOut}`);
  assert.ok(viOut.includes('gi pi iu'), `got: ${viOut}`);
  assert.ok(!/\d/.test(viOut), `Expected zero residual digits in "${viOut}"`);

  const enOut = normalizeBilingualCustomSpeech(
    'In course MI1144E, over 1000 students achieved 98.5% accuracy in 200ms.',
  );
  assert.ok(enOut.includes('em eye one one four four ee'), `got: ${enOut}`);
  assert.ok(enOut.includes('one thousand'), `got: ${enOut}`);
  assert.ok(enOut.includes('ninety eight point five percent'), `got: ${enOut}`);
  assert.ok(!/\d/.test(enOut), `Expected zero residual digits in "${enOut}"`);
});

test('special_notation 15-minute studio section provides 115 ready-to-read prompts with zero raw digits', () => {
  assert.equal(VOICE_CATEGORY_META.special_notation.fixedGoalSeconds, 15 * 60);
  const specialPrompts = INITIAL_VOICE_PROMPTS.filter((p) => p.category === 'special_notation');
  assert.equal(specialPrompts.length, 115);
  for (const p of specialPrompts) {
    assert.ok(!/\d/.test(p.text), `Prompt ${p.id} should not contain raw digits: "${p.text}"`);
    assert.ok(p.text.length >= 45, `Prompt ${p.id} too short: "${p.text}"`);
  }
});

test('Vietnamese mathematical expressions read as "a ích cộng bê" and NEVER "ây ích xì cộng bi"', () => {
  const linear = normalizeBilingualCustomSpeech('Xét hàm số bậc nhất ax + b = 0');
  assert.ok(linear.includes('a ích cộng bê bằng không'), `got: ${linear}`);
  assert.ok(!linear.includes('ây'), `must not say ây: ${linear}`);
  assert.ok(!linear.includes('ích xì'), `must not say ích xì: ${linear}`);
  assert.ok(!/\bbi\b/.test(linear), `must not say bi: ${linear}`);

  const matrixEq = normalizeBilingualCustomSpeech('Giải hệ phương trình tuyến tính Ax = b với det(A) != 0');
  assert.ok(matrixEq.includes('a ích bằng bê'), `got: ${matrixEq}`);
  assert.ok(matrixEq.includes('định thức của a khác không'), `got: ${matrixEq}`);

  const quad = normalizeBilingualCustomSpeech('Phương trình bậc hai ax^2 + bx + c = 0 và 2x^2 - 3x + 1 = 0');
  assert.ok(quad.includes('a ích bình phương cộng bê ích cộng xê bằng không'), `got: ${quad}`);
  assert.ok(quad.includes('hai ích bình phương trừ ba ích cộng một bằng không'), `got: ${quad}`);

  const setBigO = normalizeBilingualCustomSpeech('Với x ∈ A ∪ B thì độ phức tạp vẫn là O(n log n)');
  assert.ok(setBigO.includes('ích thuộc a hợp bê'), `got: ${setBigO}`);
  assert.ok(setBigO.includes('O of n log n'), `got: ${setBigO}`);
});
