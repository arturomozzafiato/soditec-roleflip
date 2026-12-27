import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { demo } from '../lib/demo';
import { dsaLessons } from '../lib/dsa-demo';
import { lessonHelp, lessonHelpDetailed, evaluateTurn, pronunciationForVBee, suggestCheckpoints } from '../lib/fein';
import { OFF_TOPIC_REPLY } from '../lib/fein-scope';
import { getLessonKnowledgeGraph } from '../lib/knowledge-graph';
import { clearLearnedPronunciations } from '../lib/vbee-pronunciation';
import type { Checkpoint, Lesson, Turn } from '../lib/types';
import { parseLesson } from '../lib/validation';

const originalFetch = globalThis.fetch;
const envNames = [
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'ROLEFLIP_AUDIENCE',
  'OLLAMA_MODEL',
  'OLLAMA_BASE_URL',
];
const originalSettings = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
beforeEach(() => {
  for (const key of envNames) delete process.env[key];
  clearLearnedPronunciations();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of envNames) {
    if (originalSettings[key] === undefined) delete process.env[key];
    else process.env[key] = originalSettings[key];
  }
});

function fakeGemini(handler: (data: any, url: string, generationConfig: unknown) => unknown) {
  process.env.GEMINI_API_KEY = 'test-only';
  process.env.ROLEFLIP_AUDIENCE = 'adults';
  globalThis.fetch = async (url, options) => {
    const payload = JSON.parse(String(options?.body));
    const result = handler(JSON.parse(payload.contents[0].parts[0].text), String(url), payload.generationConfig);
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }],
    });
  };
}

const [mean, trap, apply] = demo.checkpoints;
test('verbatim Vietnamese and accentless dictation invite rephrasing with source attribution', async () => {
  const answer = demo.segments[1].text;
  for (const text of [answer, answer.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')]) {
    const result = await evaluateTurn(demo, mean, text, []);
    assert.equal(result.status, 'rephrase');
    assert.match(result.evidence, /00:08–00:16/);
    assert.equal(result.engine, 'local');
  }
});

test('a shared technical phrase plus an original explanation can earn credit', async () => {
  const result = await evaluateTurn(
    demo,
    mean,
    'Tổng số trang của cả nhóm chia cho số thành viên sẽ cho biết phần của mỗi bạn nếu mình phát lại các trang thật đều.',
    [],
  );
  assert.equal(result.status, 'understood');
});

test('the reference mean rubric requires both collection and division by the group size', async () => {
  for (const answer of [
    'Em tính tổng rồi chia cho số người trong nhóm.',
    'Cộng các trang của mọi người rồi chia cho năm bạn.',
  ]) {
    assert.equal((await evaluateTurn(demo, mean, answer, [])).status, 'understood');
  }
  for (const answer of [
    'Em chỉ cộng tất cả các trang.',
    'Em cộng tổng rồi chia cho 3.',
    'Em lấy 30 chia cho 5 bằng 7.',
    'Tổng chia cho 5 à? Em không biết.',
  ]) {
    assert.equal((await evaluateTurn(demo, mean, answer, [])).status, 'developing', answer);
  }
});

test('a complete spoken explanation passes immediately', async () => {
  const answer = 'Em cộng số trang của năm bạn để tìm tổng, sau đó chia cho năm. Nếu chia đều ba mươi trang thì mỗi bạn được sáu trang.';
  const first = await evaluateTurn(demo, mean, answer, []);
  assert.equal(first.status, 'understood');
  assert.ok(first.evidence);
});

test('the trap rubric checks ordering, corrected value and explicit negation', async () => {
  assert.equal(
    (
      await evaluateTurn(
        demo,
        trap,
        'Phải sắp xếp lại theo thứ tự trước. Số ở giữa là 6 nên Fein nhầm.',
        [],
      )
    ).status,
    'understood',
  );
  for (const answer of [
    'Chọn 6.',
    'Phải xếp tăng dần rồi chọn 8.',
    'Không cần sắp xếp, trung vị là 6.',
  ]) {
    assert.equal((await evaluateTurn(demo, trap, answer, [])).status, 'developing');
  }
});

test('a pupil can complete a partial answer in the next turn at the same checkpoint', async () => {
  const partial = 'Mình cần sắp xếp lại cả dãy trước.';
  const evaluation = await evaluateTurn(demo, trap, partial, []);
  const prior = [{ checkpointId: trap.id, answer: partial, evaluation }];
  assert.equal((await evaluateTurn(demo, trap, 'Số đứng giữa là 6 trang.', prior)).status, 'understood');
  assert.equal(
    (await evaluateTurn(demo, trap, 'Số đứng giữa là 6 trang.', [{ ...prior[0], checkpointId: 'khac' }]))
      .status,
    'developing',
  );
});

test('a prepared multiple choice problem scores by its stored key without spoiling wrong attempts', async () => {
  fakeGemini(() => { throw new Error('MCQ should not use reasoning'); });
  for (const [index, answer] of apply.choices!.entries()) {
    const result = await evaluateTurn(demo, apply, answer, []);
    const isCorrect = index === apply.correctIndex;
    assert.equal(result.status, isCorrect ? 'understood' : 'developing');
    assert.equal(result.engine, 'local');
    if (isCorrect) assert.ok(result.feedback.includes(apply.explanation!));
    else assert.ok(!result.feedback.includes(apply.explanation!));
  }
  await assert.rejects(evaluateTurn(demo, apply, 'Một phương án ngoài danh sách', []));
});

test('trap mode withholds fallacy name until the learner passes', async () => {
  const wrong = await evaluateTurn(demo, trap, 'Em nghĩ số nào ở giữa cũng được.', []);
  assert.equal(wrong.status, 'developing');
  assert.ok(!wrong.feedback.includes(trap.fallacy!));
  const right = await evaluateTurn(
    demo,
    trap,
    'Phải sắp xếp lại theo thứ tự tăng dần trước. Số ở giữa là 6 nên trung vị bằng 6.',
    [],
  );
  assert.equal(right.status, 'understood');
  assert.ok(right.feedback.includes(trap.fallacy!));
});

test('arbitrary lessons and revised prompts do not inherit the statistics rubric', async () => {
  const variants: [Lesson, Checkpoint][] = [
    [{ ...demo, id: 'khac', segments: [{ start: 0, end: 24, text: 'Nội dung khác.' }] }, mean],
    [demo, { ...mean, prompt: 'Hãy tính tổng số sách.' }],
    [{ ...demo, segments: [{ ...demo.segments[0], text: 'Lời mới' }] }, mean],
  ];
  for (const [lesson, question] of variants) {
    assert.equal(
      (await evaluateTurn(lesson, question, 'Tính tổng rồi chia cho số người.', [])).status,
      'developing',
    );
  }
});

test('unreleased slides and captions crossing the stop cannot enter grounding or copy detection', async () => {
  const lesson: Lesson = {
    ...demo,
    segments: [
      { start: 0, end: 9, text: 'Đoạn đã xem về số trung bình.' },
      { start: 20, end: 30, text: 'Nội dung này chưa nói xong trước điểm dừng.' },
      { start: 25, end: 35, text: 'Đây là đoạn bắt đầu sau thời gian đã dừng.' },
    ],
    slides: [
      { page: 1, at: 8, text: 'Trang được phép xuất hiện trong mốc học hiện tại.' },
      { page: 2, at: null, text: 'Trang chưa được gắn thời gian' },
      { page: 3, at: 26, text: 'Trang sẽ được giảng sau' },
    ],
  };
  let sent: any;
  fakeGemini((data, url, generationConfig) => {
    assert.match(url, /\/gemini-3\.5-flash-lite:generateContent$/);
    assert.deepEqual((generationConfig as { thinkingConfig?: unknown }).thinkingConfig, {
      thinkingLevel: 'MINIMAL',
    });
    sent = data;
    return { status: 'developing', feedback: 'Bạn có thể tự đưa ví dụ không?', source: 0 };
  });
  const foreign: Turn = {
    checkpointId: trap.id,
    answer: 'đáp án của mốc khác',
    evaluation: { status: 'understood', evidence: 'khác', feedback: 'khác', engine: 'local' },
  };
  const result = await evaluateTurn(lesson, mean, 'Ví dụ em đang nghĩ đến là một hộp thẻ.', [foreign]);
  assert.equal(result.engine, 'gemini');
  assert.deepEqual(sent.sources, [lesson.slides[0].text, lesson.segments[0].text]);
  assert.deepEqual(sent.previous, []);
  assert.equal(sent.answer.includes('hộp thẻ'), true);
  assert.match(result.evidence, /^Slide 1/);
  assert.equal((await evaluateTurn(lesson, mean, lesson.segments[1].text, [])).status, 'developing');
});

test('invalid evidence, provider failures and entirely missing sources cannot produce a model mark', async () => {
  fakeGemini(() => ({ status: 'understood', feedback: 'Hay lắm bạn nhé.', source: 1234 }));
  assert.equal((await evaluateTurn(demo, mean, 'Lấy tổng rồi chia cho số bạn.', [])).engine, 'local');
  globalThis.fetch = async () => {
    throw Error('unavailable');
  };
  assert.equal((await evaluateTurn(demo, mean, 'Lấy tổng rồi chia cho số bạn.', [])).engine, 'local');
  assert.equal(
    (
      await evaluateTurn(
        { ...demo, segments: [], slides: [] },
        mean,
        'Lấy tổng rồi chia cho số bạn.',
        [],
      )
    ).status,
    'developing',
  );
});

test('suggestions respect cue ends, available duration, modes, and maximum checkpoint count', async () => {
  assert.deepEqual(await suggestCheckpoints([], 10), []);
  assert.deepEqual(await suggestCheckpoints([{ start: 0, end: 10, text: 'Dài quá.' }], 9), []);
  const result = await suggestCheckpoints(demo.segments, demo.duration);
  assert.deepEqual(
    result.map((c) => c.mode),
    ['teach', 'trap', 'apply'],
  );
  assert.equal(new Set(result.map((c) => c.at)).size, 3);
  assert.deepEqual(
    result.map((c) => c.at),
    result.map((c) => c.at).sort((a, b) => a - b),
  );
  assert.ok(
    result.every((c) => c.reviewStart < c.at && c.at <= demo.duration && c.prompt.length > 12 && c.id),
  );
  assert.equal((await suggestCheckpoints(demo.segments.slice(0, 1), 15)).length, 1);
});

test('a new transcript produces a publishable MCQ and named fallacy offline', async () => {
  const segments = [
    { start: 0, end: 10, text: 'Một cửa hàng ghi lại số lượng khách mỗi ngày.' },
    { start: 10, end: 20, text: 'Tần số là số lần một giá trị xuất hiện.' },
    { start: 20, end: 30, text: 'Trong tuần, cửa hàng có 4 ngày đông khách.' },
  ];
  const checkpoints = await suggestCheckpoints(segments, 30);
  const lesson = { ...demo, duration: 30, segments, checkpoints };
  const saved = parseLesson(lesson);
  const [, trap, quiz] = saved.checkpoints;
  assert.ok(trap.fallacy && trap.explanation);
  assert.ok(quiz.choices?.[quiz.correctIndex!]);
  assert.throws(() => parseLesson({ ...lesson, checkpoints: [{ ...quiz, correctIndex: 99 }] }));
  assert.throws(() => parseLesson({ ...lesson, checkpoints: [{ ...trap, fallacy: '' }] }));
  assert.equal(parseLesson({ ...lesson, published: false, checkpoints: [{ ...quiz, choices: [] }] }).published, false);
});

test('model may choose a boundary using the whole lesson, but wording receives only the visible prefix', async () => {
  let questionSources: string[] = [];
  fakeGemini((data) => {
    if (Array.isArray(data)) return [{ segment: 0, mode: 'teach' }];
    questionSources = data.segments;
    return { title: 'Số trang', prompt: 'Bạn có thể giảng lại ý đầu tiên thế nào?' };
  });
  const [question] = await suggestCheckpoints(demo.segments, 80);
  assert.equal(question.at, 8);
  assert.deepEqual(questionSources, [demo.segments[0].text]);
});

test('a Gemini key by itself does not enable network requests for the school audience', async () => {
  process.env.GEMINI_API_KEY = 'unit-test-only';
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error('unexpected');
  };
  assert.equal((await evaluateTurn(demo, mean, 'Je propose une réponse libre.', [])).engine, 'local');
  await suggestCheckpoints(demo.segments, demo.duration);
  assert.equal(calls, 0);
});

test('Ollama receives the shared JSON schema and the scoped evidence on a custom lesson', async () => {
  process.env.OLLAMA_MODEL = 'installed-vietnamese-model';
  let url = '';
  let payload: any;
  globalThis.fetch = async (input, options) => {
    url = String(input);
    payload = JSON.parse(String(options?.body));
    return Response.json({
      done: true,
      done_reason: 'stop',
      message: {
        content: JSON.stringify({
          status: 'understood',
          feedback: 'Bạn đã nêu được ví dụ phù hợp.',
          source: 0,
        }),
      },
    });
  };
  const result = await evaluateTurn(
    { ...demo, id: 'custom' },
    mean,
    'Tôi chia đều những chiếc thẻ.',
    [],
  );
  assert.equal(result.engine, 'ollama');
  assert.equal(result.status, 'understood');
  assert.equal(url, 'http://127.0.0.1:11434/api/chat');
  assert.deepEqual(payload.format.required, ['status', 'feedback', 'source']);
  assert.equal(payload.format.properties.source.type, 'integer');
  assert.equal(payload.stream, false);
  assert.equal(payload.model, 'installed-vietnamese-model');
  assert.deepEqual(
    JSON.parse(payload.messages[1].content).sources,
    demo.segments.slice(0, 3).map((s) => s.text),
  );
  assert.match(result.evidence, /00:00–00:08/);
});

test('failing private inference stays on the private endpoint even with a qualifying Gemini configuration', async () => {
  process.env.OLLAMA_MODEL = 'missing';
  process.env.OLLAMA_BASE_URL = 'http://model-box:11434';
  process.env.ROLEFLIP_AUDIENCE = 'adults';
  process.env.GEMINI_API_KEY = 'unit-test-only';
  const destinations: string[] = [];
  globalThis.fetch = async (input) => {
    destinations.push(String(input));
    return Response.json({ error: 'unavailable' }, { status: 404 });
  };
  assert.equal((await evaluateTurn(demo, mean, 'Lấy tổng rồi chia cho số bạn.', [])).engine, 'local');
  assert.deepEqual(destinations, ['http://model-box:11434/api/chat']);
  globalThis.fetch = async () =>
    Response.json({
      done: true,
      message: {
        content: JSON.stringify({
          status: 'understood',
          feedback: 'Một kết quả bất kỳ.',
          source: 72,
        }),
      },
    });
  assert.equal((await evaluateTurn(demo, mean, 'Lấy tổng rồi chia cho số bạn.', [])).engine, 'local');
});

test('private inference can author a question using only the chosen boundary prefix', async () => {
  process.env.OLLAMA_MODEL = 'installed-model';
  const prefixes: string[][] = [];
  globalThis.fetch = async (_url, options) => {
    const payload = JSON.parse(String(options?.body));
    const data = JSON.parse(payload.messages[1].content);
    let answer;
    if (Array.isArray(data)) answer = [{ segment: 1, mode: 'teach' }];
    else {
      prefixes.push(data.segments);
      answer = {
        title: 'Chia đều',
        prompt: 'Bạn hãy dùng những tấm thẻ để giải thích cách tìm số trang trung bình.',
      };
    }
    return Response.json({ done: true, message: { content: JSON.stringify(answer) } });
  };
  const result = await suggestCheckpoints(demo.segments, demo.duration);
  assert.deepEqual(prefixes, [demo.segments.slice(0, 2).map((s) => s.text)]);
  assert.equal(result[0].at, 16);
  assert.equal(result[0].title, 'Chia đều');
});

test('on-demand help previews later concepts and prioritizes related earlier material', async () => {
  const lesson={...demo, slides:[],segments:[{start:0,end:5,text:'Khái niệm đầu tiên.'},{start:5,end:10,text:'Bằng chứng tương lai.'}]};
  assert.match(await lessonHelp(lesson,0,'khái niệm',[]),/Phần sau của video/);
  const answer=await lessonHelp(lesson,7,'khái niệm',[]);
  assert.match(answer,/Khái niệm đầu tiên/);
  assert.doesNotMatch(answer,/tương lai/);
  assert.match(await lessonHelp(lesson,7,'bằng chứng tương lai',[]),/Phần sau của video/);
});

test('Fein turns down a question that has nothing to do with learning', async () => {
  const lesson = { ...demo, slides: [], segments: [{ start: 0, end: 10, text: 'Số trung bình là tổng chia cho số phần tử.' }] };
  const heard: string[] = [];
  const ask = (question: string) =>
    lessonHelpDetailed(lesson, 10, question, [], { onLeadSentence: (lead) => void heard.push(lead) });
  let topic = 'off_topic';
  // A model that breaks the rule and tells the joke anyway.
  const joke = () => ({ topic, reply: 'Có một con vịt đi vào quán nước. Rồi nó gọi cà phê.', source: 0 });

  fakeGemini(joke);
  const plain = await ask('Kể một trò đùa đi');
  assert.equal(plain.reply, OFF_TOPIC_REPLY);
  assert.equal(plain.evidence, '');
  assert.equal(plain.sketch, undefined, 'nothing is drawn on the board');

  globalThis.fetch = async () =>
    new Response(
      [...JSON.stringify(joke())]
        .map((text) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`)
        .join(''),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  assert.equal((await ask('Kể một trò đùa đi')).reply, OFF_TOPIC_REPLY);
  assert.deepEqual(heard, [], 'the joke is never spoken');

  topic = 'learning';
  assert.match((await ask('Số trung bình là gì?')).reply, /con vịt/);
  assert.deepEqual(heard, ['Có một con vịt đi vào quán nước.']);
});

test('all Fein speaking paths use gemini-api-hydrogen-low-thinking mapped to Hydrogen LOW thinking', async () => {
  const calls: { url: string; thinkingConfig: unknown }[] = [];
  fakeGemini((data, url, generationConfig) => {
    calls.push({ url, thinkingConfig: (generationConfig as { thinkingConfig?: unknown }).thinkingConfig });
    if ('candidates' in data) return { terms: [{ word: 'polymorphism', sound: 'pô-li-mo-phi-zừm' }] };
    return { reply: 'Đây là giải thích ngắn của Fein.', source: 0 };
  });
  process.env.GEMINI_MODEL = 'gemini-api-hydrogen-low-thinking';
  const lesson = { ...demo, slides: [], segments: [{ start: 0, end: 10, text: 'Khái niệm cơ bản.' }] };
  const helpReply = await lessonHelp(lesson, 5, 'khái niệm là gì', []);
  const spoken = await pronunciationForVBee('Soạn file latex và polymorphism cùng Fein.');
  assert.equal(helpReply, 'Đây là giải thích ngắn của Fein.');
  assert.equal(spoken, 'Soạn phai la-tếch và pô-li-mo-phi-zừm cùng phin.');
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.url, /\/gemini-4-hydrogen:generateContent$/);
    assert.deepEqual(call.thinkingConfig, { thinkingLevel: 'LOW' });
  }
});

test('Vietnamese phonetic TTS normalizes LaTeX commands, Fein->phin, document->đốc-kiu-mần, Big-O, and caches unseen terms', async () => {
  let calls = 0;
  fakeGemini((data) => {
    calls++;
    assert.ok(data.candidates.includes('encapsulation'));
    return { terms: [{ word: 'encapsulation', sound: 'en-cáp-su-lây-sừn' }] };
  });
  const first = await pronunciationForVBee(
    'Hỏi Fein và Finn về \\documentclass[12pt]{article}, Big-O O(n log n) và encapsulation trong document.',
  );
  assert.match(first, /phin và phin/);
  assert.match(first, /đốc-kiu-mần-cờ-lát/);
  assert.match(first, /12 pi-ti/);
  assert.match(first, /a-ti-cồ/);
  assert.match(first, /bích-ô/);
  assert.match(first, /ô nờ lốc nờ/);
  assert.match(first, /en-cáp-su-lây-sừn/);
  assert.match(first, /đốc-kiu-mần/);
  // Repeated call uses cached pronunciation without extra Gemini call
  const second = await pronunciationForVBee('Ôn lại encapsulation trong document với Fein.');
  assert.match(second, /en-cáp-su-lây-sừn/);
  assert.match(second, /phin/);
  assert.equal(calls, 1);
});

test('100% verbatim transcript copy triggers rote-learning warning and Socratic Turn-1 bare definition asks deepening example', async () => {
  const customLesson: Lesson = {
    ...demo,
    id: 'algo-rote-test',
    segments: [
      { start: 0, end: 15, text: 'Ngăn xếp hoạt động theo nguyên tắc vào sau ra trước.' },
    ],
    slides: [],
  };
  const cp: Checkpoint = {
    id: 'stack-cp',
    at: 15,
    reviewStart: 0,
    mode: 'teach',
    title: 'Nguyên lý ngăn xếp',
    prompt: 'Hãy giải thích nguyên lý ngăn xếp.',
    note: 'Hiểu bản chất LIFO.',
  };

  // 1. 100% verbatim copy of even a 10-word segment -> roteSuspected = true, similarity = 100%
  const rote = await evaluateTurn(
    customLesson,
    cp,
    'Ngăn xếp hoạt động theo nguyên tắc vào sau ra trước.',
    [],
  );
  assert.equal(rote.status, 'rephrase');
  assert.equal(rote.roteSuspected, true);
  assert.equal(rote.transcriptSimilarity, 100);

  // 2. Socratic Deepening: Turn 1 accurate bare definition without example -> asks deepening follow-up!
  fakeGemini(() => ({
    status: 'understood',
    feedback: 'Bạn nêu đúng quy tắc phần tử thêm vào cuối sẽ lấy ra đầu tiên.',
    source: 0,
  }));
  const turn1 = await evaluateTurn(
    customLesson,
    cp,
    'Phần tử nào mình cất vào cuối cùng thì lúc lấy ra sẽ lấy phần tử đó đầu tiên.',
    [],
  );
  assert.equal(turn1.status, 'developing');
  assert.equal(turn1.deepeningAsked, true);
  assert.match(turn1.feedback, /\?/);

  // 3. Turn 2 learner provides concrete example -> passes with `understood`!
  const turn2 = await evaluateTurn(
    customLesson,
    cp,
    'Ví dụ chồng bát đĩa rửa xong: chiếc đĩa đặt lên trên cùng sẽ được lấy ra dùng trước tiên.',
    [{ checkpointId: cp.id, answer: 'Phần tử cất cuối lấy đầu.', evaluation: turn1 }],
  );
  assert.equal(turn2.status, 'understood');
});

test('free-tier Flash models use HIGH thinking for teacher authoring and LOW thinking for students', async () => {
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_AUTHOR_MODEL;
  const seen: { url: string; thinkingConfig: unknown }[] = [];
  fakeGemini((data, url, generationConfig) => {
    seen.push({ url, thinkingConfig: (generationConfig as { thinkingConfig?: unknown }).thinkingConfig });
    if (Array.isArray(data)) return [{ segment: 0, mode: 'teach' }];
    if ('segments' in data) return { title: 'Tóm tắt', prompt: 'Hãy giải thích lại bằng lời của em.' };
    return { reply: 'Gợi ý ngắn cho sinh viên.', source: 0 };
  });
  const lesson: Lesson = {
    ...demo,
    duration: 20,
    slides: [],
    segments: [{ start: 0, end: 18, text: 'Nội dung bài giảng mẫu để tạo điểm dừng.' }],
    checkpoints: [],
  };
  await suggestCheckpoints(lesson.segments, 20);
  await lessonHelp(lesson, 15, 'giải thích giúp em', []);
  assert.ok(
    seen.some(
      (c) =>
        /\/gemini-3\.5-flash-lite:generateContent$/.test(c.url) &&
        JSON.stringify(c.thinkingConfig) === JSON.stringify({ thinkingLevel: 'MINIMAL' }),
    ),
    'Teacher authoring must use gemini-3.5-flash-lite with MINIMAL thinking',
  );
  assert.ok(
    seen.some(
      (c) =>
        /\/gemini-3\.5-flash-lite:generateContent$/.test(c.url) &&
        JSON.stringify(c.thinkingConfig) === JSON.stringify({ thinkingLevel: 'MINIMAL' }),
    ),
    'Student help must use gemini-3.5-flash-lite with MINIMAL thinking',
  );
});

test('Fein Co-Drawing Whiteboard Agent and Cross-Course Knowledge Graph attach live sketches and foundational jump links', async () => {
  const dpLesson = dsaLessons.find((l) => l.id === 'dsa-quy-hoach-dong')!;
  const bstLesson = dsaLessons.find((l) => l.id === 'dsa-cay-nhi-phan')!;
  assert.ok(dpLesson && bstLesson);

  // 1. Knowledge Graph links Dynamic Programming & BST back to Recursion and Big-O foundational lessons
  const graph = getLessonKnowledgeGraph(dpLesson.id);
  assert.ok(
    graph.prerequisites.some((p) => p.lessonId === 'dsa-de-quy-co-ban'),
    'DP must link to foundational Recursion lesson',
  );
  assert.ok(
    graph.prerequisites.some((p) => p.lessonId === 'dsa-do-phuc-tap-big-o'),
    'DP must link to foundational Big-O lesson',
  );

  // 2. When student struggles at DP checkpoint mentioning recursion / base case -> gets Co-Drawing sketch + Prerequisite Bridge!
  const struggle = await evaluateTurn(
    dpLesson,
    dpLesson.checkpoints[0],
    'Em chưa nhớ điều kiện dừng cơ sở của đệ quy là gì.',
    [],
  );
  assert.equal(struggle.status, 'developing');
  assert.ok(struggle.sketch && struggle.sketch.steps.length >= 3, 'Must attach Fein Co-Drawing sketch');
  assert.ok(struggle.sketch.annotations && struggle.sketch.annotations.length >= 1, 'Must attach red board annotation');
  assert.equal(struggle.prerequisite?.lessonId, 'dsa-de-quy-co-ban');
  assert.ok(struggle.prerequisite!.endAt > struggle.prerequisite!.startAt);

  // 3. When student clicks "Không hiểu? Hỏi Fein ngay" on BST asking about O(log n) -> gets Co-Drawing sketch + Big-O Bridge!
  const helpRes = await lessonHelpDetailed(bstLesson, 14, 'Tại sao chia đôi lại có độ phức tạp Big-O là O(log n)?', []);
  assert.ok(helpRes.sketch && helpRes.sketch.steps.length >= 3);
  assert.equal(helpRes.prerequisite?.lessonId, 'dsa-do-phuc-tap-big-o');
});

test('an answer that no AI could judge does not lock the learner out of the lesson', async () => {
  const lesson = dsaLessons.find((l) => l.id === 'dsa-do-phuc-tap-big-o')!;
  const cp = lesson.checkpoints.find((c) => c.mode === 'teach')!;
  const answer = 'Duyệt danh sách một triệu phần tử tốn một triệu bước, còn chia đôi thì chỉ khoảng hai mươi bước.';
  const first = await evaluateTurn(lesson, cp, answer, []);
  assert.equal(first.unmarked, undefined, 'the first answer still gets a question back');
  const prior: Turn[] = [{ checkpointId: cp.id, answer, evaluation: first }];
  const second = await evaluateTurn(lesson, cp, answer, prior);
  assert.equal(second.unmarked, true);
  assert.equal(second.status, 'developing', 'it is not reported as understood');
  assert.equal(second.sketch, undefined, 'nothing is marked as a mistake');
  assert.equal((await evaluateTurn(lesson, cp, 'Em chưa biết.', prior)).unmarked, undefined);
  assert.equal((await evaluateTurn(lesson, cp, lesson.segments[1].text, prior)).status, 'rephrase');
  fakeGemini(() => ({ status: 'developing', feedback: 'Bạn nói rõ hơn về số bước nhé?', source: 0 }));
  assert.equal((await evaluateTurn(lesson, cp, answer, prior)).unmarked, undefined, 'a judged answer stays judged');
});
