import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { normalizeBilingualCustomSpeech, normalizeTechnicalSpeech } from '../lib/vbee-pronunciation';
import { buildSilentMp3Frames } from '../lib/mp3-utils';
import { feinGpuSpeech } from '../lib/fein-gpu-tts';
import {
  compileAxesOps,
  compileBarOps,
  compileContainerOps,
  compileCurveOps,
  compileGraphEdgeOps,
  compileGraphVertexOps,
  compileObjectItemOps,
  compilePointOps,
  createInitialVisualSceneState,
  type OpHelper,
} from '../lib/whiteboard-drawings';
import {
  getCourseJob,
  regenerateLessonVideoFromTranscript,
  repairCourseJobAudio,
  sanitizeBoards,
  startSyllabusCourseJob,
  waitForCourseJob,
} from '../lib/course-generator';
import { getLMSCourse, listPublishedLMSCourses } from '../lib/lms-store';
import { AppError, getLesson, saveTeacherEditedLesson } from '../lib/store';
import { mediaDirectory } from '../lib/ingest';
import { loginWithGmail, loginWithHustSso } from '../lib/users';
import {
  FEIN_VOICE_PROFILES,
  findAdminVoiceProfileByEmail,
  normalizeFeinVoiceId,
} from '../lib/fein-voice-profiles';
import {
  consumePrewarmedClauseAudio,
  setPrewarmedClauseAudio,
  splitFastSpokenClauses,
} from '../lib/fein-global-ticket';
import {
  computeSpeechEndWaitMs,
  isIncompleteVietnameseUtterance,
} from '../lib/speech-turn-detector';
import {
  checkCustomVoiceGpuStatusNonWaking,
  clearCustomVoiceGpuAwake,
  probeOrWakeCustomVoiceGpu,
  recordCustomVoiceGpuAwake,
} from '../lib/vbee';
import {
  deleteCloudVoiceTake,
  getCloudVoiceTakeAudio,
  listAllVoiceProfilesSummary,
  listCloudVoiceTakes,
  saveCloudVoiceTake,
} from '../lib/voice-studio-store';

function makeHelper(): OpHelper {
  let seq = 0;
  return {
    nextId: () => `op-${++seq}`,
    stepStart: 0,
    measure: (txt, size) => txt.length * size * 0.52,
    jitter: (pts) => pts,
  };
}

function buildTestSyllabusPdf(lines: string[]): File {
  const escaped = lines
    .map((line, idx) => `BT /F1 11 Tf 24 ${740 - idx * 22} Td (${line.replace(/[()\\]/g, '')}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${escaped.length} >>\nstream\n${escaped}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, obj] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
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
    'discrete-math-sets.pdf',
    { type: 'application/pdf' },
  );
}

function runSyncUpgradesAssertions() {
  // 1. SoDiTEC × RoleFlip brand pronunciation expands naturally without reading ×/x as nhân or ích
  const cases = [
    'Chào mừng bạn đến với SoDiTEC × RoleFlip!',
    'Nền tảng học sâu SoDiTEC x RoleFlip của Bách khoa',
    'Hệ sinh thái SolidTech × RoleFlip hỗ trợ sinh viên',
  ];
  for (const input of cases) {
    const bilingual = normalizeBilingualCustomSpeech(input).toLowerCase();
    assert.ok(
      bilingual.includes('sô đi tếch kết hợp cùng role flip'),
      `Expected "sô đi tếch kết hợp cùng role flip" in: ${bilingual}`,
    );
    assert.ok(!bilingual.includes('nhân'), `Must NOT read × as "nhân": ${bilingual}`);
    assert.ok(!/\bích\b/.test(bilingual), `Must NOT read x as "ích": ${bilingual}`);
  }

  const pureVi = normalizeTechnicalSpeech('Chào mừng tới SoDiTEC × RoleFlip').toLowerCase();
  assert.ok(pureVi.includes('sô đi tếch'), `Pure VI should expand SoDiTEC: ${pureVi}`);
  assert.ok(!pureVi.includes('nhân'), `Pure VI must NOT read × as nhân: ${pureVi}`);

  // 1b. Indexed math variables X1, X2, x₁, x₂, f(x₁) = f(x₂), 2x₁ + 3, x₁², f⁻¹, ℝ, and parentheses
  const xUpper = normalizeBilingualCustomSpeech('Xét hai nghiệm X1 và X2 hoặc x1, x2').toLowerCase();
  assert.ok(xUpper.includes('ích một và ích hai'), `Expected "ích một và ích hai", got: ${xUpper}`);
  assert.ok(!/\d/.test(xUpper), `Must leave zero raw digits in X1/X2: ${xUpper}`);

  const bareX = normalizeBilingualCustomSpeech('X1 X2').toLowerCase();
  assert.equal(bareX, 'ích một ích hai');

  const mappingSpeech = normalizeBilingualCustomSpeech(
    'Ta viết phương trình ánh xạ f(x₁) = f(x₂) tương ứng với 2x₁ + 3 = 2x₂ + 3 và x₁² = x₂² trên tập đích ℝ để tìm f⁻¹ (Bijection).',
  ).toLowerCase();
  assert.ok(mappingSpeech.includes('ép ích một bằng ép ích hai'), `got: ${mappingSpeech}`);
  assert.ok(mappingSpeech.includes('hai ích một cộng ba bằng hai ích hai cộng ba'), `got: ${mappingSpeech}`);
  assert.ok(mappingSpeech.includes('ích một bình phương bằng ích hai bình phương'), `got: ${mappingSpeech}`);
  assert.ok(mappingSpeech.includes('tập đích rờ'), `got: ${mappingSpeech}`);
  assert.ok(mappingSpeech.includes('ép nghịch đảo'), `got: ${mappingSpeech}`);
  assert.ok(!/[₁₂²⁻¹ℝ()]|\d/.test(mappingSpeech), `Zero OOV math symbols/digits allowed: ${mappingSpeech}`);

  const matrixSpeech = normalizeBilingualCustomSpeech(
    'Khai triển theo các phần tử a₁₁, a₁₂, a₁₃ với cơ sở B = {v₁, v₂, vₙ} và B\' của f(x₁, x₂, x₃).',
  ).toLowerCase();
  assert.ok(matrixSpeech.includes('a một một'), `got: ${matrixSpeech}`);
  assert.ok(matrixSpeech.includes('a một hai'), `got: ${matrixSpeech}`);
  assert.ok(matrixSpeech.includes('a một ba'), `got: ${matrixSpeech}`);
  assert.ok(matrixSpeech.includes('vê nờ'), `got: ${matrixSpeech}`);
  assert.ok(matrixSpeech.includes('bê phẩy'), `got: ${matrixSpeech}`);
  assert.ok(matrixSpeech.includes('ép của ích một, ích hai, ích ba'), `got: ${matrixSpeech}`);

  // 2. Whiteboard vector engine draws shopping carts, fruit baskets, Venn sets, outside items, 2D curves, and graphs
  const h = makeHelper();
  const scene = createInitialVisualSceneState();

  // 1. Shopping cart + fruits + outside non-member
  const cart = compileContainerOps('cart', 'Giỏ hàng tập A', h);
  assert.ok(cart.ops.some((op) => op.kind === 'poly'), 'Shopping cart has wire basket polygon');
  assert.ok(cart.ops.filter((op) => op.kind === 'stroke').length >= 6, 'Shopping cart draws mesh wires & wheels');
  scene.hasContainer = true;
  scene.containerKind = 'cart';

  const apple = compileObjectItemOps(
    { type: 'draw_item', icon: 'apple', zone: 'inside', text: 'Táo ∈ A' },
    'Táo ∈ A',
    'Giỏ hàng tập A',
    scene,
    h,
  );
  assert.ok(
    apple.ops.some((op) => op.kind === 'poly' && op.fill === '#fca5a5') &&
      apple.ops.some((op) => op.kind === 'stroke' && op.color === '#dc2626'),
    'Apple renders red vector fruit body + stem + leaf',
  );

  const outsideBook = compileObjectItemOps(
    { type: 'draw_item', icon: 'book', zone: 'outside', text: 'Sách ∉ A' },
    'Sách ∉ A',
    'Giỏ hàng tập A',
    scene,
    h,
  );
  const redCrossStrokes = outsideBook.ops.filter(
    (op) => op.kind === 'stroke' && op.color === '#e11d48',
  );
  assert.ok(redCrossStrokes.length >= 2, 'Outside element (∉) draws red cross exclusion mark');

  // 2. Woven fruit basket & Venn diagram
  const basket = compileContainerOps('basket', 'Giỏ trái cây B', h);
  assert.ok(basket.ops.length >= 6, 'Woven basket renders wicker lattice + handle');
  const venn = compileContainerOps('venn', 'Tập A | Tập B', h);
  assert.ok(venn.ops.filter((op) => op.kind === 'poly').length >= 2, 'Venn diagram draws two intersecting sets');

  // 3. 2D Coordinate Graph: axes, curve y = 2x + 1, parabola y = x², point, and bar chart
  const graphScene = createInitialVisualSceneState();
  const axes = compileAxesOps('x | f(x)', graphScene, h);
  assert.equal(graphScene.hasAxes, true);
  assert.ok(axes.ops.some((op) => op.kind === 'stroke' && op.arrowHead === true));

  const curve = compileCurveOps(
    { type: 'plot_curve', curve: 'quadratic', text: 'y = x² - 2' },
    'y = x² - 2',
    graphScene,
    h,
  );
  assert.ok(curve.ops.some((op) => op.kind === 'stroke' && op.pts.length > 20), 'Curve plots smooth multi-point polyline');

  const pt = compilePointOps(
    { type: 'plot_point', coord: [2, 2], text: 'M(2, 2)' },
    'M(2, 2)',
    graphScene,
    h,
  );
  assert.ok(pt.ops.some((op) => op.kind === 'stroke' && op.dashed === true), 'Point draws dashed projection lines');

  const vec = compilePointOps(
    { type: 'plot_point', coord: [3, 1], asVector: true, text: 'v = (3, 1)' },
    'v = (3, 1)',
    graphScene,
    h,
  );
  assert.ok(vec.ops.some((op) => op.kind === 'stroke' && op.arrowHead === true), 'Vector draws arrow from origin');

  const bar = compileBarOps({ type: 'plot_bar', value: 80, text: 'Nhóm 1: 80' }, 'Nhóm 1: 80', graphScene, h);
  assert.ok(bar.ops.some((op) => op.kind === 'fill'), 'Bar chart renders filled bar');

  // 4. Vertex-Edge Network / Tree Graph
  const netScene = createInitialVisualSceneState();
  const v0 = compileGraphVertexOps('Root (10)', netScene, h);
  const v1 = compileGraphVertexOps('Left (5)', netScene, h);
  assert.equal(netScene.vertices.length, 2);
  assert.ok(v0.ops.length > 0 && v1.ops.length > 0);
  const edge = compileGraphEdgeOps({ type: 'graph_edge', from: 0, to: 1, directed: true }, 'nhỏ hơn', netScene, h);
  assert.ok(edge.ops.some((op) => op.kind === 'stroke' && op.arrowHead === true));

  // 2b. Verify zero-overflow geometry on long vertex labels ("Universal Set U"), descriptive axes ("Trục tọa độ Oxy"), and dual-oval mappings
  const longNetScene = createInitialVisualSceneState();
  const longV = compileGraphVertexOps('Universal Set U', longNetScene, h);
  const vMeta = longNetScene.vertices[0];
  const vTextOp = longV.ops.find((o) => o.kind === 'text');
  assert.ok(vTextOp && vTextOp.kind === 'text');
  for (const lw of vTextOp.widths) {
    assert.ok(lw <= vMeta.rx * 2 - 12, `Vertex text width ${lw} must fit inside ellipse width ${vMeta.rx * 2}`);
  }

  const descAxesScene = createInitialVisualSceneState();
  const descAxes = compileAxesOps('Trục tọa độ Oxy', descAxesScene, h);
  for (const op of descAxes.ops) {
    if (op.kind === 'text') {
      const rightEdge =
        op.anchor === 'end' ? op.x : op.anchor === 'middle' ? op.x + (op.widths[0] || 0) / 2 : op.x + (op.widths[0] || 0);
      assert.ok(rightEdge < 640, `Axis text "${op.lines.join(' ')}" must never cross divider 652 (rightEdge=${rightEdge})`);
    }
  }

  const dualMapScene = createInitialVisualSceneState(2);
  const domOval = compileContainerOps('set_oval', 'Tập nguồn ℝ', h, dualMapScene);
  const codOval = compileContainerOps('set_oval', 'Tập đích ℝ', h, dualMapScene);
  assert.ok(domOval.bbox.x + domOval.bbox.w < codOval.bbox.x + 20, 'Domain and Codomain ovals must sit side-by-side without overlapping');
  assert.ok(codOval.ops.some((o) => o.kind === 'stroke' && o.arrowHead === true), 'Dual mapping draws arrow f between Domain and Codomain');

  // 3. sanitizeBoards eliminates title-only empty PDF boards by deriving rich visual content from narration
  const degenerateRaw = [
    {
      kind: 'theory',
      title: 'Khái niệm Tập hợp và Phần tử',
      layout: 'notes',
      steps: [
        {
          narration: 'Chào các bạn, tập hợp là một khái niệm nền tảng dùng để gom các đối tượng phân biệt thành một chỉnh thể.',
          action: { type: 'none' },
        },
        {
          narration: 'Nếu phần tử a nằm trong tập hợp A, ta viết ký hiệu a thuộc A.',
          action: { type: 'write', text: '' },
        },
        {
          narration: 'Ngược lại nếu b không nằm trong tập A, ta ký hiệu b không thuộc A.',
          action: { type: 'highlight', target: 0 },
        },
      ],
    },
  ];

  const cleaned = sanitizeBoards(degenerateRaw);
  assert.equal(cleaned.length, 1);
  const board = cleaned[0];
  assert.equal(board.steps.length, 3);
  for (const step of board.steps) {
    assert.notEqual(step.action.type, 'none', 'action.type must never remain "none"');
    assert.ok((step.action.text || '').trim().length >= 8, `Every step must draw visible body text, got: "${step.action.text}"`);
  }

  // 4. Plaintext admin secrets are never leaked in any client or server source file and Voice Studio APIs enforce requireAdmin
  function walkFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) out.push(...walkFiles(full));
      else if (/\.(ts|tsx|js|jsx)$/.test(entry)) out.push(full);
    }
    return out;
  }

  const allClientChecks = [...walkFiles(join(process.cwd(), 'components')), ...walkFiles(join(process.cwd(), 'app'))];
  for (const file of allClientChecks) {
    const src = readFileSync(file, 'utf8');
    const isUseClient = /^\s*['"]use client['"]/m.test(src);
    if (isUseClient) {
      assert.ok(
        !src.includes('DEFAULT_ADMIN_CODE_SHA256') && !src.includes('ADMIN_PROFILE_CODE_SHA256'),
        `Admin credential verifier must NEVER appear in client file: ${file}`,
      );
    }
  }

  for (const routeRel of [
    'app/api/teacher/voice-studio/takes/route.ts',
    'app/api/teacher/voice-studio/expand/route.ts',
    'app/api/teacher/voice-studio/test-model/route.ts',
    'app/api/teacher/voice-studio/revoice-all/route.ts',
  ]) {
    const routeSrc = readFileSync(join(process.cwd(), routeRel), 'utf8');
    assert.ok(routeSrc.includes('requireAdmin'), `${routeRel} must enforce requireAdmin()`);
    assert.ok(!routeSrc.includes('requireTeacher'), `${routeRel} must not allow non-admin teachers via requireTeacher()`);
  }

  // 5. 4 Fein Voice Profiles & Team Emails + Prosody-Preserving Sentence Splitter (never chops mid-sentence commas!)
  assert.equal(FEIN_VOICE_PROFILES.length, 4);
  assert.equal(findAdminVoiceProfileByEmail('minhtn.edu@gmail.com')?.id, 'minh');
  assert.equal(findAdminVoiceProfileByEmail('buil65690@gmail.com')?.id, 'linh');
  assert.equal(findAdminVoiceProfileByEmail('duonghuyhoang810@gmail.com')?.id, 'hoang');
  assert.equal(findAdminVoiceProfileByEmail('ngminhvy08@gmail.com')?.id, 'vy');
  assert.equal(normalizeFeinVoiceId('LINH'), 'linh');
  assert.equal(normalizeFeinVoiceId('unknown-voice'), 'linh');

  const multiSentence =
    'Chào bạn, Fein nghe rõ rồi! Với phương trình a ích cộng bê bằng không, khi hệ số a khác không, ta tìm được nghiệm duy nhất bằng trừ bê chia a.';
  const clauses = splitFastSpokenClauses(multiSentence);
  assert.equal(clauses.length, 2, `Must split ONLY into 2 complete sentences, never at commas: ${JSON.stringify(clauses)}`);
  assert.equal(clauses[0], 'Chào bạn, Fein nghe rõ rồi!');
  assert.ok(clauses[1].includes('khi hệ số a khác không, ta tìm được nghiệm duy nhất'), 'Commas inside sentence must remain intact for smooth prosody');

  const shortTwoSentence = 'Nghiệm là âm bê chia a. Ta cần hệ số a khác không.';
  assert.deepEqual(
    splitFastSpokenClauses(shortTwoSentence),
    ['Nghiệm là âm bê chia a.', 'Ta cần hệ số a khác không.'],
    'Even short <=68-char two-sentence replies must split so Sentence 1 speaks immediately',
  );

  // Clause-aware Vietnamese speech turn detector never cuts off mid-sentence
  assert.equal(isIncompleteVietnameseUtterance('Cho tôi hỏi về'), true);
  assert.equal(isIncompleteVietnameseUtterance('Phương trình bậc nhất và'), true);
  assert.equal(isIncompleteVietnameseUtterance('Ví dụ như'), true);
  assert.equal(isIncompleteVietnameseUtterance('Cảm ơn'), false);
  assert.equal(isIncompleteVietnameseUtterance('Giải thích phương trình bậc nhất một ẩn'), false);
  assert.ok(
    computeSpeechEndWaitMs('Giải thích phương trình bậc nhất', false) >= 1600,
    'Unfinalized interim segment must NEVER cut off early',
  );
  assert.ok(
    computeSpeechEndWaitMs('Cho tôi hỏi một chút về', true) >= 1400,
    'Dangling Vietnamese preposition/conjunction must extend wait window',
  );
  assert.equal(
    computeSpeechEndWaitMs('Giải thích giúp mình phương trình bậc nhất', true),
    380,
    'Complete finalized sentence commits cleanly after 380ms',
  );
  assert.equal(
    computeSpeechEndWaitMs('Trung vị', true),
    380,
    'Short complete 2-word Vietnamese answer must commit in 380ms without false incomplete delay',
  );

  // Verify 3D plush sleeping & drowsy half-open eyelid sprite layers exist and are valid PNGs
  for (const relLayer of [
    'public/fein-avatar/layers/eyelids-closed.png',
    'public/fein-avatar/layers/eyelids-half.png',
  ]) {
    const buf = readFileSync(join(process.cwd(), relLayer));
    assert.ok(buf.byteLength > 2000, `${relLayer} must be a non-empty high-res PNG layer`);
    assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG');
  }

  // Pre-warmed Sentence 1 cache isolates audio buffers by voiceId and remains reusable within TTL
  const fakeBufMinh = Buffer.from('mp3-minh');
  const fakeBufLinh = Buffer.from('mp3-linh');
  setPrewarmedClauseAudio('Chào bạn!', Promise.resolve(fakeBufMinh), 'minh');
  setPrewarmedClauseAudio('Chào bạn!', Promise.resolve(fakeBufLinh), 'linh');
  assert.ok(consumePrewarmedClauseAudio('Chào bạn!', 'hoang') === null, 'Different voiceId must not consume wrong voice buffer');
  assert.ok(consumePrewarmedClauseAudio('Chào bạn!', 'minh') !== null);
  assert.ok(consumePrewarmedClauseAudio('Chào bạn!', 'linh') !== null);
  assert.ok(consumePrewarmedClauseAudio('Chào bạn!', 'linh') !== null, 'Prewarmed audio stays cached across replay/prefetch reads within TTL');
}

async function runIsolatedAutonomousAndEditSuite() {
  process.env.CUSTOM_TTS_URL = 'https://voice-engine.test';
  process.env.GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-image';
  process.env.GEMINI_IMAGE_API_KEY = 'image-test-key';
  delete process.env.ROLEFLIP_FORCE_LOCAL_TTS;
  delete process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN;
  process.env.GEMINI_API_KEY = 'lecture-test-key';
  const mockMp3 = buildSilentMp3Frames(17, 24000, 2, 3, 64).bytes;
  const mockCover = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#249565' } }).png().toBuffer();
  const originalFetch = globalThis.fetch;
  let inFlight = 0;
  let peakInFlight = 0;
  let verified = true;
  let imageRequests = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.doesNotMatch(url, /translate_tts|vbee\.vn/);
    if (url.endsWith('/models/gemini-3.1-flash-image:generateContent')) {
      imageRequests++;
      const payload = JSON.parse(String(init?.body));
      assert.match(payload.contents[0].parts[0].text, /Toán Rời Rạc Autonomous Test/);
      assert.equal(payload.contents[0].parts[1].inlineData.mimeType, 'image/png');
      assert.deepEqual(payload.generationConfig.responseModalities, ['IMAGE']);
      assert.equal(payload.generationConfig.imageConfig.imageSize, '1K');
      return Response.json({ candidates: [{ content: { parts: [{
        inlineData: { mimeType: 'image/png', data: mockCover.toString('base64') },
      }] } }] });
    }
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      const payload = JSON.parse(String(init?.body));
      const source = JSON.parse(payload.contents[0].parts[0].text);
      const topics = ['Tập hợp và phần tử', 'Quan hệ và ánh xạ'];
      const isFinal = source.priorBoards?.length === 4;
      const narration = 'Ta xét tập hợp các quả táo và quả cam để phân biệt quan hệ thuộc tập với quan hệ tập con. Mỗi ký hiệu biểu diễn một mối quan hệ riêng, nên ta sẽ đọc thành lời rồi kiểm tra bằng ví dụ cụ thể trên bảng.';
      const output = source.lesson
        ? {
            description: source.lesson.summary,
            boards: Array.from({ length: 4 }, (_, index) => ({
              kind: isFinal ? (index < 3 ? 'example' : 'summary') : 'theory',
              title: `${source.lesson.title} · ${index + 1}`,
              layout: 'notes',
              steps: Array.from({ length: 8 }, () => ({
                narration,
                action: { type: 'write', text: 'Táo thuộc tập trái cây' },
              })),
            })),
            checkpoints: isFinal ? [
              { afterBoardIndex: 1, mode: 'teach', title: 'Khái niệm', prompt: 'Tập hợp là gì?', note: 'Giải thích bằng ví dụ.' },
              { afterBoardIndex: 3, mode: 'trap', title: 'Phân biệt', prompt: 'Em hãy sửa ký hiệu.', note: 'Nhìn lại định nghĩa.', fallacy: 'Nhầm phần tử với tập con.', explanation: 'Táo là phần tử.' },
              { afterBoardIndex: 5, mode: 'apply', title: 'Vận dụng', prompt: 'Chọn trái cây.', note: 'Ôn ví dụ.', choices: ['Táo', 'Bàn', 'Ghế', 'Sách'], correctIndex: 0, choiceExplanations: ['Táo là trái cây.', 'Bàn là đồ nội thất.', 'Ghế là đồ nội thất.', 'Sách để đọc.'] },
            ] : [],
          }
        : {
            title: 'Toán Rời Rạc Autonomous Test',
            code: 'IT3020',
            shortDescription: 'Học về tập hợp và quan hệ.',
            chapters: [{ title: 'Toán rời rạc', lessons: topics.map((title) => ({
              title, summary: 'Dùng ví dụ để giải thích khái niệm.', keyTopics: ['Tập hợp', 'Phần tử'],
            })) }],
          };
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output) }] } }] });
    }
    if (url !== 'https://voice-engine.test/v1/tts') return originalFetch(input, init);
    const request = JSON.parse(String(init?.body));
    assert.equal(request.voice_id, 'linh');
    assert.equal(request.strict_voice, true);
    assert.equal(request.nfe_step, 16, 'Default course/studio feinGpuSpeech must use nfe_step=16');
    assert.equal(request.response_format, 'mp3', 'Default course/studio feinGpuSpeech must use mp3');
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    inFlight--;
    return new Response(new Uint8Array(mockMp3), {
      headers: {
        'X-Fein-Voice-Id': 'linh',
        ...(verified ? { 'X-Fein-Voice-Verification': 'verified-speaker-v1' } : {}),
      },
    });
  };
  await Promise.all(['Một', 'Hai', 'Ba', 'Bốn', 'Năm'].map((text) => feinGpuSpeech(text)));
  assert.equal(peakInFlight, 1, 'Five simultaneous requests must share one GPU slot by default');
  const prevConcurrency = process.env.CUSTOM_TTS_CONCURRENCY;
  process.env.CUSTOM_TTS_CONCURRENCY = '3';
  peakInFlight = 0;
  try {
    await Promise.all(['Sáu', 'Bảy', 'Tám', 'Chín', 'Mười'].map((text) => feinGpuSpeech(text)));
    assert.equal(peakInFlight, 3, 'CUSTOM_TTS_CONCURRENCY=3 must allow three simultaneous GPU requests');
    process.env.CUSTOM_TTS_CONCURRENCY = '20';
    peakInFlight = 0;
    await Promise.all(Array.from({ length: 20 }, (_, i) => feinGpuSpeech(`Câu kiểm tra số ${i + 1} trên mười GPU.`)));
    assert.equal(peakInFlight, 20, 'CUSTOM_TTS_CONCURRENCY=20 must dispatch 20 simultaneous requests across 10 GPUs');
  } finally {
    if (prevConcurrency === undefined) delete process.env.CUSTOM_TTS_CONCURRENCY;
    else process.env.CUSTOM_TTS_CONCURRENCY = prevConcurrency;
  }
  verified = false;
  await assert.rejects(feinGpuSpeech('Chưa xác minh giọng'), /chưa xác nhận/);
  verified = true;

  const lecturer = loginWithHustSso({
    email: 'thay.minh@hust.edu.vn',
    name: 'TS. Trịnh Nhật Minh',
  });

  const pdf = buildTestSyllabusPdf([
    'Discrete Mathematics IT3020 Syllabus',
    'Unit 1: Sets, Elements, Fruit Basket Metaphor, and Venn Operations',
    'Unit 2: Relations, Functions, and Coordinate Graphs',
  ]);

  // Start Autonomous + AutoPublish job — NO manual approveCoursePlanJob or approveCourseScriptsJob calls!
  const job = await startSyllabusCourseJob({
    file: pdf,
    ownerId: lecturer.id,
    targetLessonCount: 2,
    customTitle: 'Toán Rời Rạc Autonomous Test',
    courseCode: 'IT3020',
    autonomous: true,
    autoPublish: true,
  });
  assert.equal(job.autonomous, true);
  assert.equal(job.autoPublish, true);

  await waitForCourseJob(job.id);
  const finished = getCourseJob(job.id);
  assert.equal(finished.status, 'completed', finished.error);
  assert.equal(finished.lessons.length, 2);
  assert.equal(finished.targetLessonCount, null);
  assert.ok(finished.lessons.every(({ duration }) => duration >= 360 && duration <= 1800));
  assert.ok(finished.lessons.every(({ lessonId }) => getLesson(lessonId).feinVoiceVersion?.includes('|linh|')));
  assert.ok(finished.courseId, 'autoPublish=true must automatically publish the generated LMS course');

  const publishedCourses = listPublishedLMSCourses();
  assert.ok(publishedCourses.some((c) => c.id === finished.courseId));
  const course = getLMSCourse(finished.courseId!);
  assert.ok(course && course.published);
  assert.equal(course.bannerSource, 'gemini', finished.coverError);
  assert.match(course.bannerUrl, /\.webp$/);
  const cover = readFileSync(join(mediaDirectory(), course.bannerUrl.split('/').at(-1)!));
  const coverMetadata = await sharp(cover).metadata();
  assert.equal(coverMetadata.width, 1280);
  assert.equal(coverMetadata.height, 720);
  const gap = await sharp(cover).extract({ left: 1040, top: 651, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(gap.every((channel, index) => Math.abs(channel - [36, 149, 101][index]) < 8),
    'The background remains visible between Fein and the RoleFlip wordmark');
  for (const area of [{ left: 970, width: 65 }, { left: 1050, width: 204 }]) {
    const region = await sharp(cover).extract({ ...area, top: 632, height: 48 }).toBuffer();
    const logoPart = await sharp(region).stats();
    assert.ok(logoPart.channels[2].stdev > 12, 'Both the mascot and wordmark are present');
  }

  const retiredAudio = getLesson(finished.lessons[0].lessonId).video.src;
  repairCourseJobAudio(finished.id);
  await waitForCourseJob(finished.id);
  const repaired = getCourseJob(finished.id);
  assert.equal(repaired.status, 'completed', repaired.error);
  assert.ok(repaired.retiredAudioUrls?.includes(retiredAudio));
  assert.notEqual(getLesson(repaired.lessons[0].lessonId).video.src, retiredAudio);
  assert.equal(imageRequests, 1, 'Revoicing preserves the existing homepage image');

  // Verify every generated lesson has non-empty boards AND supports full post-generation editing even while published!
  const firstLessonId = finished.lessons[0].lessonId;
  const lessonBefore = getLesson(firstLessonId);
  assert.equal(lessonBefore.published, true);
  assert.ok((lessonBefore.whiteboard?.boards.length ?? 0) >= 3);

  // Edit title, checkpoints, AND custom cart/fruit whiteboard board on the PUBLISHED lesson via saveTeacherEditedLesson
  const customWhiteboard = {
    boards: [
      {
        kind: 'theory' as const,
        title: 'Tập hợp minh hoạ bằng Xe đẩy hàng',
        layout: 'illustration' as const,
        steps: [
          {
            narration: 'Hãy hình dung tập hợp A như một chiếc xe đẩy hàng siêu thị chứa các loại quả.',
            action: { type: 'draw_container' as const, containerKind: 'cart' as const, text: 'Xe đẩy Tập A' },
          },
          {
            narration: 'Quả táo nằm trong xe đẩy nên táo là phần tử thuộc tập hợp A.',
            action: { type: 'draw_item' as const, icon: 'apple' as const, zone: 'inside' as const, text: 'Táo ∈ A' },
          },
          {
            narration: 'Cuốn sách nằm ngoài xe đẩy nên sách không thuộc tập hợp A.',
            action: { type: 'draw_item' as const, icon: 'book' as const, zone: 'outside' as const, text: 'Sách ∉ A' },
          },
          {
            narration: 'Từ đó ta ghi ký hiệu toán học chính xác sang bên phải bảng.',
            action: { type: 'write' as const, style: 'formula' as const, text: 'Táo ∈ A,  Sách ∉ A' },
          },
        ],
      },
      ...lessonBefore.whiteboard!.boards.slice(1),
    ],
  };

  const editedPublished = saveTeacherEditedLesson({
    ...lessonBefore,
    title: 'Bài 1 (Đã tinh chỉnh hậu kỳ): Tập hợp & Xe đẩy',
    whiteboard: customWhiteboard,
  });
  assert.equal(editedPublished.published, true);
  assert.equal(editedPublished.title, 'Bài 1 (Đã tinh chỉnh hậu kỳ): Tập hợp & Xe đẩy');
  assert.equal(editedPublished.whiteboard?.boards[0].steps[0].action.containerKind, 'cart');

  // Also regenerate full audio/video on the ALREADY-PUBLISHED lesson with updated whiteboard!
  const regenerated = await regenerateLessonVideoFromTranscript({
    lessonId: firstLessonId,
    whiteboard: customWhiteboard,
    allowPublished: true,
  });
  assert.equal(regenerated.published, true);
  assert.equal(regenerated.whiteboard?.boards[0].title, 'Tập hợp minh hoạ bằng Xe đẩy hàng');
  assert.ok(regenerated.duration > 1);

  const { enqueueCourseTask } = await import('../lib/course-tasks');
  const { POST: runCloudWorker } = await import('../app/api/teacher/ai-course/[jobId]/work/route');
  Object.assign(process.env, {
    COURSE_TASKS_QUEUE: 'projects/test-project/locations/asia-southeast1/queues/courses',
    PUBLIC_ORIGIN: 'https://roleflip.test',
    ROLEFLIP_COOKIE_SECRET: 'test-cloud-signing-key',
    ROLEFLIP_R2_DB_SYNC: '1',
    ROLEFLIP_R2_DB_ALLOW_EMPTY: '1',
    R2_ACCOUNT_ID: 'test-account',
    R2_BUCKET_NAME: 'test-bucket',
    R2_ACCESS_KEY_ID: 'test-access-id',
    R2_SECRET_ACCESS_KEY: 'test-r2-key',
    R2_PUBLIC_BASE_URL: 'https://media.test',
    CUSTOM_TTS_API_KEY: 'test-gpu-key',
    GEMINI_IMAGE_VERTEX_PROJECT: 'test-project',
  });
  const mockProviders = globalThis.fetch;
  const uploads = new Map<string, string>();
  let holds = 0;
  type QueuedRequest = { url: string; headers: Record<string, string>; body: string };
  const tasks: QueuedRequest[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'metadata.google.internal') return Response.json({ access_token: 'test' });
    if (url.hostname === 'cloudtasks.googleapis.com') {
      tasks.push(JSON.parse(String(init?.body)).task.httpRequest as QueuedRequest);
      return Response.json({});
    }
    if (url.hostname === 'test-account.r2.cloudflarestorage.com') {
      if (init?.method !== 'PUT') return new Response(null, { status: 404 });
      uploads.set(url.pathname, new Headers(init.headers).get('content-type') ?? '');
      return new Response(null, { status: 200, headers: { etag: '"test-r2-etag"' } });
    }
    if (url.hostname === 'voice-engine.test' && url.pathname === '/v1/hold') {
      holds++;
      return Response.json({ held: true });
    }
    if (url.hostname === 'aiplatform.googleapis.com') {
      assert.match(url.pathname, /projects\/test-project\/locations\/global\/publishers\/google\/models/);
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test');
    }
    return mockProviders(input, init);
  };

  const queued = await startSyllabusCourseJob({
    file: pdf, ownerId: lecturer.id, targetLessonCount: 1, customTitle: 'Toán Rời Rạc Autonomous Test',
    courseCode: 'IT3020', autonomous: true, autoPublish: true,
  });
  await enqueueCourseTask(queued.id);
  assert.equal(getCourseJob(queued.id).status, 'planning', 'Submission leaves the work to Cloud Tasks');
  assert.equal(uploads.get('/test-bucket/state/roleflip.sqlite.enc'), 'application/octet-stream');
  assert.equal(tasks.length, 1);
  const task = tasks[0];
  const workerResponse = await runCloudWorker(new Request(task.url, {
    method: 'POST', headers: task.headers, body: Buffer.from(task.body, 'base64').toString('utf8'),
  }), { params: Promise.resolve({ jobId: queued.id }) });
  assert.equal(workerResponse.status, 200, await workerResponse.clone().text());
  const completedInCloud = getCourseJob(queued.id);
  assert.equal(completedInCloud.status, 'completed', completedInCloud.error);
  assert.equal(getLMSCourse(completedInCloud.courseId!).published, true);
  assert.ok([...uploads.values()].includes('audio/mpeg'));
  assert.ok([...uploads.values()].includes('image/webp'));
  assert.equal(holds, 1, 'The worker keeps the GPU active without a browser request');

  // Verify adminLogin server-side validation via Next headers mock or direct AppError check on wrong code
  const { adminLogin, matchAdminProfileByCode } = await import('../lib/auth');
  await assert.rejects(
    () => adminLogin('WRONG_CODE_123'),
    (err: unknown) => err instanceof AppError && err.status === 403,
  );
  assert.equal(matchAdminProfileByCode('WRONG_CODE_123'), null);
  process.env.ROLEFLIP_ADMIN_CODE = 'only-in-the-server-secrets';
  assert.equal(matchAdminProfileByCode('only-in-the-server-secrets'), 'minh');
  delete process.env.ROLEFLIP_ADMIN_CODE;
  assert.equal(matchAdminProfileByCode('only-in-the-server-secrets'), null);

  // Verify Gmail login automatically promotes all 4 team emails to 'admin' role
  for (const [email, expectedName] of [
    ['buil65690@gmail.com', 'Bùi Khánh Linh'],
    ['duonghuyhoang810@gmail.com', 'Dương Huy Hoàng'],
    ['ngminhvy08@gmail.com', 'Nguyễn Minh Vy'],
    ['minhtn.edu@gmail.com', 'Trịnh Nhật Minh'],
  ] as const) {
    const u = await loginWithGmail({ email });
    assert.equal(u.role, 'admin', `${email} must be promoted to admin`);
    assert.equal(u.name, expectedName);
  }

  // Verify 4 isolated Voice Studios (minh, linh, hoang, vy) store independent datasets & R2 prefixes without collision
  const dummyWav = Buffer.alloc(64);
  dummyWav.write('RIFF', 0, 'ascii');
  dummyWav.writeUInt32LE(56, 4);
  dummyWav.write('WAVEfmt ', 8, 'ascii');

  for (const vid of ['minh', 'linh', 'hoang', 'vy'] as const) {
    await saveCloudVoiceTake({
      voiceId: vid,
      promptId: 'p-shared-001',
      category: 'bilingual_stem',
      text: `Câu thu mẫu riêng của ${vid}`,
      durationSec: 6.2,
      peakDb: -9.5,
      rmsDb: -18.2,
      clipped: false,
      sampleRate: 48000,
      wavBytes: dummyWav,
    });
  }

  for (const vid of ['minh', 'linh', 'hoang', 'vy'] as const) {
    const takes = listCloudVoiceTakes(vid);
    assert.equal(takes.length, 1, `Studio ${vid} must see only its own isolated take`);
    assert.equal(takes[0].text, `Câu thu mẫu riêng của ${vid}`);
    assert.equal(
      takes[0].r2Key,
      vid === 'minh' ? 'voice-dataset/wavs/p-shared-001.wav' : `voice-datasets/${vid}/wavs/p-shared-001.wav`,
    );
    const wavOut = await getCloudVoiceTakeAudio('p-shared-001', vid);
    assert.equal(wavOut?.byteLength, 64);
  }

  const summaries = listAllVoiceProfilesSummary();
  assert.equal(summaries.length, 4);
  assert.ok(summaries.every((s) => s.clipCount === 1 && s.hasCustomVoiceReady));

  await deleteCloudVoiceTake('p-shared-001', 'linh');
  assert.equal(listCloudVoiceTakes('linh').length, 0);
  assert.equal(listCloudVoiceTakes('minh').length, 1, 'Deleting linh take must never affect minh dataset');
  assert.equal(listCloudVoiceTakes('hoang').length, 1);
  assert.equal(listCloudVoiceTakes('vy').length, 1);

  // Verify non-waking GPU status check vs cold-boot wakeup orchestration
  const prevUrl = process.env.CUSTOM_TTS_URL;
  const origFetch = globalThis.fetch;
  try {
    process.env.CUSTOM_TTS_URL = 'https://gpu-mock.roleflip.local';
    clearCustomVoiceGpuAwake();
    let gpuHits = 0;
    let gpuReady = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.startsWith('https://gpu-mock.roleflip.local')) {
        gpuHits++;
        if (u.endsWith('/health')) {
          return Response.json({ ok: true, ready: gpuReady });
        }
        if (u.endsWith('/warmup')) {
          gpuReady = true;
          return Response.json({ ok: true, warm: true });
        }
      }
      return origFetch(input);
    }) as typeof fetch;

    // 1. Fresh/idle session check MUST return 'sleeping' WITHOUT hitting the GPU URL!
    const st1 = await checkCustomVoiceGpuStatusNonWaking();
    assert.equal(st1.state, 'sleeping');
    assert.equal(st1.awake, false);
    assert.equal(gpuHits, 0, 'Non-waking status check must NOT cold-boot sleeping GPU on passive page visits');

    // 2. Clicking Fein when GPU is cold returns 'waking' (coldBoot=true) on trigger, then 'awake' on await
    const trigCold = await probeOrWakeCustomVoiceGpu('trigger');
    assert.equal(trigCold.coldBoot, true);
    assert.equal(trigCold.state, 'waking');
    const awaited = await probeOrWakeCustomVoiceGpu('await');
    assert.equal(awaited.awake, true);
    assert.equal(awaited.state, 'awake');

    // 3. Subsequent page load while GPU is warm confirms '/health' -> returns 'awake' immediately!
    recordCustomVoiceGpuAwake();
    const st2 = await checkCustomVoiceGpuStatusNonWaking();
    assert.equal(st2.state, 'awake');
    assert.equal(st2.awake, true);

    const trigWarm = await probeOrWakeCustomVoiceGpu('trigger');
    assert.equal(trigWarm.awake, true);
    assert.equal(trigWarm.coldBoot, false);
  } finally {
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) delete process.env.CUSTOM_TTS_URL;
    else process.env.CUSTOM_TTS_URL = prevUrl;
  }
}

if (process.argv.includes('--run-autonomous-isolated')) {
  runIsolatedAutonomousAndEditSuite().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  test('SoDiTEC × RoleFlip pronunciation, Cart/Basket/Graph vector engine, non-empty PDF boards, and Admin guard', () => {
    runSyncUpgradesAssertions();
  });

  test('Autonomous PDF-to-Course pipeline (zero manual gates) + Full post-publish script/board/video editing', () => {
    const folder = mkdtempSync(join(tmpdir(), 'roleflip-auto-v4-'));
    try {
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ROLEFLIP_DATA_DIR: folder };
      delete childEnv.NODE_TEST_CONTEXT;
      const res = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--run-autonomous-isolated'],
        {
          env: childEnv,
          encoding: 'utf8',
          windowsHide: true,
          timeout: 240_000,
        },
      );
      if (res.error) throw res.error;
      assert.equal(res.status, 0, res.stderr + '\n' + res.stdout);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
