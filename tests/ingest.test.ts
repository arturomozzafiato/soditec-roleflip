import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GET, HEAD } from '../app/api/media/[name]/route';
import {
  boundedForm,
  ingestLesson,
  IngestError,
  mp4Duration,
  parseTranscript,
  transcribe,
  youtubeId,
} from '../lib/ingest';
import { localSpeechAvailable } from '../lib/local-speech';
import { geminiSpeechTranscript, SpeechProviderError, timedPhrases } from '../lib/google-transcript';
import { GET as getCapabilities } from '../app/api/capabilities/route';

test('Google word offsets retain the video clock across chunks and split after pauses', () => {
  const words = [
    { word: 'Trung', startOffset: '0s', endOffset: '0.2s' },
    { word: 'vị.', startOffset: '0.26s', endOffset: '0.8s' },
    { word: 'Sáu', startOffset: '1.1s', endOffset: '1.4s' },
  ];
  assert.deepEqual(timedPhrases(words, 240, 10), [
    { start: 240, end: 240.8, text: 'Trung vị.' }, { start: 241.1, end: 241.4, text: 'Sáu' },
  ]);
  assert.throws(() => timedPhrases([{ ...words[0], endOffset: '11s' }], 240, 10));
});

test('recognizes the actual YouTube host and a specific video ID', () => {
  const id = 'dQw4w9WgXcQ';
  for (const url of [
    `https://youtu.be/${id}?t=30`,
    `https://www.youtube.com/watch?v=${id}`,
    `https://m.youtube.com/shorts/${id}`,
  ]) {
    assert.equal(youtubeId(url), id);
  }
  for (const url of [
    'https://youtu.be.example/watch?v=' + id,
    'https://youtube.com/playlist?list=abc',
    'file:///lecture.mp4',
  ]) {
    assert.throws(() => youtubeId(url), IngestError);
  }
});

test('preserves explicit SRT/VTT cue times, Vietnamese multiline text, and skips VTT notes', () => {
  const srt =
    '1\r\n00:00:03,750 --> 00:00:05,200\r\nXin chào\r\ncác bạn.\r\n\r\n2\r\n00:00:06,100 --> 00:00:09,000\r\nHai &amp; ba';
  const vtt =
    'WEBVTT\n\nNOTE Ghi chú\nẨn khỏi nguồn\n\nA\n00:03.750 --> 00:05.200 align:start\n<v Thầy>Xin chào\ncác bạn.\n\n00:06.100 --> 00:09.000\nHai &amp; ba';
  const expected = [
    { start: 3.75, end: 5.2, text: 'Xin chào các bạn.' },
    { start: 6.1, end: 9, text: 'Hai & ba' },
  ];
  assert.deepEqual(parseTranscript(srt), expected);
  assert.deepEqual(parseTranscript(vtt), expected);
});

test('timestamped teacher lines are grounded through their end, rejecting unknown or invalid intervals', () => {
  const input = '[00:00] Nội dung A\n[00:10 – 00:12] Nội dung B\n00:15 Nội dung C';
  assert.deepEqual(
    parseTranscript(input, 20).map((s) => [s.start, s.end]),
    [
      [0, 10],
      [10, 12],
      [15, 20],
    ],
  );
  assert.throws(() => parseTranscript(input), /thời lượng/);
  assert.throws(() => parseTranscript(input, 14), /thứ tự/);
  assert.throws(() => parseTranscript('00:08 Sau\n00:04 Trước', 12), /thứ tự/);
  assert.throws(() => parseTranscript('00:74 Thời gian sai', 100), /không hợp lệ/);
  assert.throws(() => parseTranscript('Nội dung rời rạc'), /Dòng 1/);
});

function atom(type: string, ...contents: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + contents.reduce((sum, part) => sum + part.length, 0), 0);
  header.write(type, 4);
  return Buffer.concat([header, ...contents]);
}
function sampleMP4(version = 0) {
  const metadata = Buffer.alloc(36);
  metadata[0] = version;
  const at = version ? 20 : 12;
  metadata.writeUInt32BE(1000, at);
  if (version) metadata.writeBigUInt64BE(20_500n, at + 4);
  else metadata.writeUInt32BE(20_500, at + 4);
  return atom('moov', atom('mvhd', metadata));
}
function upload(version = 0) {
  const bytes = Buffer.concat([
    atom('ftyp', Buffer.from('isom0000')),
    atom('mdat', Buffer.alloc(9)),
    sampleMP4(version),
  ]);
  return new File([new Uint8Array(bytes)], 'bai-giang.mp4', { type: 'video/mp4' });
}

test('reads both MP4 movie-header versions even after media data, and rejects a renamed text file', async () => {
  assert.equal(await mp4Duration(upload()), 20.5);
  assert.equal(await mp4Duration(upload(1)), 20.5);
  await assert.rejects(mp4Duration(new Blob(['a text document'])), IngestError);
});

test('uploads an MP4, serves byte ranges and HEAD for browser seeking, and keeps invalid drafts off disk', async () => {
  const previous = process.env.ROLEFLIP_DATA_DIR;
  const root = await mkdtemp(path.join(tmpdir(), 'roleflip-media-test-'));
  process.env.ROLEFLIP_DATA_DIR = root;
  let filename: string | undefined;
  try {
    const file = upload();
    const form = new FormData();
    form.set('video', file);
    form.set('transcript', '00:00 Giới thiệu\n00:15 Ôn tập');
    const result = await ingestLesson(form);
    filename = path.basename(result.video.src);
    assert.equal(result.video.kind, 'mp4');
    assert.equal(result.duration, 20.5);
    assert.equal(result.segments[1].end, 20.5);
    const context = { params: Promise.resolve({ name: filename }) };
    const request = (range: string) => new Request('http://localhost/video', { headers: { range } });
    const partial = await GET(request('bytes=8-15'), context);
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 8-15/${file.size}`);
    assert.equal(await partial.text(), 'isom0000');
    const tail = await GET(request('bytes=-4'), context);
    assert.equal((await tail.arrayBuffer()).byteLength, 4);
    const head = await HEAD(new Request('http://localhost/video'), context);
    assert.equal(Number(head.headers.get('content-length')), file.size);
    assert.equal(await head.text(), '');
    assert.equal((await GET(request('bytes=1000000-'), context)).status, 416);
    assert.equal(
      (await GET(request('bytes=8-15'), { params: Promise.resolve({ name: '../x' }) })).status,
      404,
    );
    form.set('transcript', 'lỗi');
    await assert.rejects(ingestLesson(form), /Dòng 1/);
    assert.deepEqual(await readdir(path.join(root, 'media')), [filename]);
  } finally {
    if (previous === undefined) delete process.env.ROLEFLIP_DATA_DIR;
    else process.env.ROLEFLIP_DATA_DIR = previous;
    if (filename) await rm(path.join(root, 'media', filename), { force: true });
    await rmdir(path.join(root, 'media')).catch(() => {});
    await rmdir(root);
  }
});

// Small, valid text PDF built in memory. No fixture download is needed for this regression.
function slidePDF() {
  const stream = 'BT /F1 12 Tf 20 50 Td (Trung vi) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('');
  return new File(
    [pdf + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`],
    'slides.pdf',
    { type: 'application/pdf' },
  );
}

test('manual YouTube transcript works offline and PDF page text remains untimed pending teacher alignment', async () => {
  const data = new FormData();
  data.set('youtube', 'https://youtu.be/dQw4w9WgXcQ');
  data.set('transcript', '[00:00 - 00:14] Giá trị ở giữa');
  data.set('slides', slidePDF());
  const result = await ingestLesson(data);
  assert.equal(result.duration, null);
  assert.deepEqual(result.slides, [{ page: 1, at: null, text: 'Trung vi' }]);
  assert.deepEqual(result.video, { kind: 'youtube', src: 'dQw4w9WgXcQ' });
});

test('streaming upload limit holds when the caller omits Content-Length', async () => {
  const request = new Request('http://localhost', {
    method: 'POST',
    body: new Uint8Array(1000),
    headers: { 'content-type': 'multipart/form-data; boundary=test' },
  });
  await assert.rejects(
    boundedForm(request, 128),
    (error: unknown) => error instanceof IngestError && error.status === 413,
  );
});

test('Groq audio requests use Vietnamese and request timestamps only for lectures', async (t) => {
  const previous = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'test-only';
  const calls: FormData[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(init!.body as FormData);
    return Response.json({ text: 'Xin chào' });
  });
  try {
    assert.deepEqual(await transcribe(new Blob(['test']), 'voice.webm', false, 'trung vị'), {
      text: 'Xin chào',
    });
    await transcribe(new Blob(['test']), 'lecture.mp4', true);
    assert.equal(calls[0].get('language'), 'vi');
    assert.equal(calls[0].get('prompt'), 'trung vị');
    assert.equal(calls[0].get('response_format'), 'json');
    assert.equal(calls[1].get('timestamp_granularities[]'), 'segment');
  } finally {
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test('a failed provider call removes the pending MP4 and allows retrying with a transcript', async (t) => {
  const previousKey = process.env.GROQ_API_KEY;
  const previousDir = process.env.ROLEFLIP_DATA_DIR;
  const root = await mkdtemp(path.join(tmpdir(), 'roleflip-retry-test-'));
  process.env.GROQ_API_KEY = 'test-only';
  process.env.ROLEFLIP_DATA_DIR = root;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));
  try {
    const form = new FormData();
    form.set('video', upload());
    await assert.rejects(
      ingestLesson(form),
      (e: unknown) => e instanceof IngestError && e.status === 429 && /lời giảng có mốc/.test(e.message),
    );
    assert.deepEqual(await readdir(path.join(root, 'media')), []);
  } finally {
    if (previousKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousKey;
    if (previousDir === undefined) delete process.env.ROLEFLIP_DATA_DIR;
    else process.env.ROLEFLIP_DATA_DIR = previousDir;
    await rmdir(path.join(root, 'media'));
    await rmdir(root);
  }
});

test('an operator can disable the local speech worker even when models are installed', async () => {
  const previous = process.env.ROLEFLIP_LOCAL_WHISPER;
  try {
    process.env.ROLEFLIP_LOCAL_WHISPER = '0';
    assert.equal(await localSpeechAvailable(), false);
  } finally {
    if (previous === undefined) delete process.env.ROLEFLIP_LOCAL_WHISPER;
    else process.env.ROLEFLIP_LOCAL_WHISPER = previous;
  }
});

test('Gemini STT provides cloud speech fallback and surfaces in capabilities when VBee bridge is absent', async (t) => {
  const keys = [
    'GEMINI_API_KEY',
    'ROLEFLIP_AUDIENCE',
    'GROQ_API_KEY',
    'ROLEFLIP_LOCAL_WHISPER',
    'ROLEFLIP_VBEE_BRIDGE_SECRET',
    'ROLEFLIP_VBEE_BRIDGE_URL',
    'VBEE_APP_ID',
    'VBEE_API_TOKEN',
    'CUSTOM_TTS_URL',
    'ROLEFLIP_FORCE_LOCAL_TTS',
  ] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.GEMINI_API_KEY = 'test-only';
  process.env.ROLEFLIP_AUDIENCE = 'adults';
  process.env.ROLEFLIP_LOCAL_WHISPER = '0';
  process.env.VBEE_APP_ID = 'vbee-app';
  process.env.VBEE_API_TOKEN = 'vbee-token';

  let sentPayload: any;
  t.mock.method(globalThis, 'fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
    sentPayload = JSON.parse(String(init?.body));
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ text: 'Số trung vị là 6.' }) }] } }],
    });
  });

  try {
    const capRes = await getCapabilities();
    const cap = await capRes.json();
    assert.deepEqual(cap, {
      stt: true,
      sttEngine: 'gemini',
      ttsEngine: null,
      tts: false,
      gemini: true,
      ollama: false,
      videoLimitMb: 200,
    });
    process.env.CUSTOM_TTS_URL = 'https://voice-engine.test';
    const withGpu = await (await getCapabilities()).json();
    assert.equal(withGpu.tts, true);
    assert.equal(withGpu.ttsEngine, 'custom');
    const transcript = await geminiSpeechTranscript(
      new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm;codecs=opus' }),
      'audio/webm;codecs=opus',
      'trung vị',
    );
    assert.equal(transcript, 'Số trung vị là 6.');
    assert.equal(sentPayload.contents[0].parts[0].inlineData.mimeType, 'audio/webm');
    assert.match(sentPayload.contents[0].parts[1].text, /trung vị/);

    t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429 }));
    await assert.rejects(
      geminiSpeechTranscript(new Blob([new Uint8Array([1, 2])], { type: 'audio/webm' }), 'audio/webm'),
      (err: unknown) => err instanceof SpeechProviderError && err.status === 429,
    );
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
