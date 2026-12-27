import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { r2PresignedGetUrl } from '../lib/cloud-storage';
import {
  approveCoursePlanJob,
  approveCourseScriptsJob,
  getCourseJob,
  getJobDraftScripts,
  publishGeneratedCourseJob,
  regenerateLessonVideoFromTranscript,
  resumeCourseJob,
  startSyllabusCourseJob,
  waitForCourseJob,
} from '../lib/course-generator';
import { dsaLessons } from '../lib/dsa-demo';
import { formatMathForWhiteboard } from '../lib/math-format';
import { mediaDirectory } from '../lib/ingest';
import { getLMSCourse, isCoursePublic, listPublishedLMSCourses } from '../lib/lms-store';
import { buildSilentMp3Frames, inspectAndCleanMp3 } from '../lib/mp3-utils';
import {
  AppError,
  attachPersonalReport,
  computePersonalReportMetrics,
  finishSession,
  getLesson,
  listAllRecentFinishedReports,
  listLearnerFinishedSessions,
  recordTurn,
  saveLesson,
  startSession,
} from '../lib/store';
import {
  extractHustMssv,
  listNotificationsFor,
  loginWithGmail,
  loginWithHustSso,
  loginWithPassword,
  markNotificationsRead,
  registerUser,
} from '../lib/users';
import {
  buildGoogleAuthorizeUrl,
  buildMicrosoftHustAuthorizeUrl,
  decodeOAuthTransaction,
  encodeOAuthTransaction,
  exchangeGoogleCodeForUser,
  exchangeMicrosoftHustCodeForUser,
  generatePkcePair,
  saveStoredOAuthConfig,
} from '../lib/oauth';
import { parseLesson } from '../lib/validation';

function buildSyllabusPdf(textLines: string[]): File {
  const escaped = textLines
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
    'syllabus-ai.pdf',
    { type: 'application/pdf' },
  );
}

async function runSuite() {
  // 1. User Registration, Password Login, Gmail & HUST SSO
  assert.equal(extractHustMssv('minh.tn2614819@sis.hust.edu.vn'), '202614819');
  assert.equal(extractHustMssv('an.nv235102@sis.hust.edu.vn'), '20235102');
  assert.equal(extractHustMssv('20241234@sis.hust.edu.vn'), '20241234');
  assert.equal(extractHustMssv('giangvien@hust.edu.vn'), null);

  const reg = await registerUser({
    email: 'lan.nt@gmail.com',
    password: 'Password123',
    name: 'Nguyễn Thị Lan',
    role: 'student',
  });
  assert.equal(reg.email, 'lan.nt@gmail.com');
  assert.equal(reg.role, 'student');
  await assert.rejects(
    () =>
      registerUser({
        email: 'lan.nt@gmail.com',
        password: 'Password123',
        name: 'Trùng Email',
      }),
    (e: unknown) => e instanceof AppError && e.status === 409,
  );
  const logged = await loginWithPassword('lan.nt@gmail.com', 'Password123');
  assert.equal(logged.id, reg.id);
  await assert.rejects(
    () => loginWithPassword('lan.nt@gmail.com', 'WrongPass'),
    (e: unknown) => e instanceof AppError && e.status === 401,
  );

  const gmailUser = await loginWithGmail({
    email: 'khoa.pham@gmail.com',
    name: 'Phạm Đăng Khoa',
    role: 'teacher',
  });
  assert.equal(gmailUser.provider, 'gmail');
  assert.equal(gmailUser.role, 'teacher');
  await assert.rejects(
    loginWithGmail({ email: 'khoa@yahoo.com' }),
    (e: unknown) => e instanceof AppError && e.status === 400,
  );

  const sisStudent = loginWithHustSso({
    email: 'hung.pv2512345@sis.hust.edu.vn',
    name: 'Phạm Văn Hùng',
  });
  assert.equal(sisStudent.provider, 'sis_sso');
  assert.equal(sisStudent.role, 'student');
  assert.equal(sisStudent.mssv, '202512345');

  const hustLecturer = loginWithHustSso({
    email: 'thay.nam@hust.edu.vn',
    name: 'PGS. Vũ Hoàng Nam',
  });
  assert.equal(hustLecturer.provider, 'hust_sso');
  assert.equal(hustLecturer.role, 'teacher');

  assert.throws(
    () => loginWithHustSso({ email: 'spoof@hust.edu.vn.attacker.com' }),
    (e: unknown) => e instanceof AppError && e.status === 400,
  );

  // 1b. Real OAuth 2.0 + PKCE (S256), Signed State Cookie, Google OIDC & Microsoft Graph HUST Verification
  const pkce = generatePkcePair();
  assert.ok(pkce.codeVerifier.length >= 40 && pkce.codeChallenge.length >= 40);
  const signedTx = encodeOAuthTransaction({
    provider: 'google',
    state: 'state-abc-123',
    codeVerifier: pkce.codeVerifier,
    nextPath: '/courses',
    exp: Date.now() + 60_000,
  });
  const decodedTx = decodeOAuthTransaction(signedTx, 'google', 'state-abc-123');
  assert.equal(decodedTx.codeVerifier, pkce.codeVerifier);
  assert.equal(decodedTx.nextPath, '/courses');
  assert.throws(
    () => decodeOAuthTransaction(signedTx + 'tamper', 'google', 'state-abc-123'),
    (e: unknown) => e instanceof AppError && e.status === 400,
  );
  assert.throws(
    () => decodeOAuthTransaction(signedTx, 'hust', 'state-abc-123'),
    (e: unknown) => e instanceof AppError && e.status === 400,
  );

  const googleAuthUrl = buildGoogleAuthorizeUrl({
    clientId: 'test-google-client.apps.googleusercontent.com',
    redirectUri: 'http://127.0.0.1:3167/api/auth/google/callback',
    state: 'state-abc-123',
    codeChallenge: pkce.codeChallenge,
  });
  assert.match(googleAuthUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
  assert.match(googleAuthUrl, /code_challenge_method=S256/);

  const msAuthUrl = buildMicrosoftHustAuthorizeUrl({
    clientId: 'test-ms-client-id',
    tenantId: 'organizations',
    redirectUri: 'http://127.0.0.1:3167/api/auth/hust/callback',
    state: 'state-ms-456',
    codeChallenge: pkce.codeChallenge,
    domainHint: 'sis.hust.edu.vn',
  });
  assert.match(
    msAuthUrl,
    /^https:\/\/login\.microsoftonline\.com\/organizations\/oauth2\/v2\.0\/authorize\?/,
  );
  assert.match(msAuthUrl, /domain_hint=sis\.hust\.edu\.vn/);

  saveStoredOAuthConfig({
    googleClientId: 'test-google-client.apps.googleusercontent.com',
    googleClientSecret: 'GOCSPX-test-secret',
    microsoftClientId: 'test-ms-client-id',
    microsoftClientSecret: 'ms-test-secret',
  });

  const origFetch = globalThis.fetch;
  try {
    let googleVerified = true;
    let msEmail = 'duc.nm2416789@sis.hust.edu.vn';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.real_google_tok' }), { status: 200 });
      }
      if (u === 'https://openidconnect.googleapis.com/v1/userinfo') {
        return new Response(
          JSON.stringify({
            email: 'real.student.vn@gmail.com',
            email_verified: googleVerified,
            name: 'Nguyễn Minh Đức',
          }),
          { status: 200 },
        );
      }
      if (u.startsWith('https://login.microsoftonline.com/')) {
        return new Response(JSON.stringify({ access_token: 'eyJ.ms_graph_tok' }), { status: 200 });
      }
      if (u.startsWith('https://graph.microsoft.com/v1.0/me')) {
        return new Response(
          JSON.stringify({
            displayName: 'Nguyễn Minh Đức',
            mail: msEmail,
            userPrincipalName: msEmail,
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const verifiedGmail = await exchangeGoogleCodeForUser({
      code: '4/0AbCdEf',
      codeVerifier: pkce.codeVerifier,
      redirectUri: 'http://127.0.0.1:3167/api/auth/google/callback',
    });
    assert.equal(verifiedGmail.email, 'real.student.vn@gmail.com');
    assert.equal(verifiedGmail.provider, 'gmail');
    assert.equal(verifiedGmail.role, 'student');

    googleVerified = false;
    await assert.rejects(
      exchangeGoogleCodeForUser({
        code: '4/0AbCdEf',
        codeVerifier: pkce.codeVerifier,
        redirectUri: 'http://127.0.0.1:3167/api/auth/google/callback',
      }),
      (e: unknown) => e instanceof AppError && e.status === 401,
    );

    const verifiedSis = await exchangeMicrosoftHustCodeForUser({
      code: '0.AX_ms_code',
      codeVerifier: pkce.codeVerifier,
      redirectUri: 'http://127.0.0.1:3167/api/auth/hust/callback',
    });
    assert.equal(verifiedSis.email, 'duc.nm2416789@sis.hust.edu.vn');
    assert.equal(verifiedSis.mssv, '202416789');
    assert.equal(verifiedSis.role, 'student');

    msEmail = 'random.user@outlook.com';
    await assert.rejects(
      exchangeMicrosoftHustCodeForUser({
        code: '0.AX_ms_code',
        codeVerifier: pkce.codeVerifier,
        redirectUri: 'http://127.0.0.1:3167/api/auth/hust/callback',
      }),
      (e: unknown) => e instanceof AppError && e.status === 403,
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. Pure-TypeScript MPEG Layer III Engine & Cloudflare R2 SigV4 Signer
  const silenceA = buildSilentMp3Frames(1.2, 24000, 2, 3);
  const silenceB = buildSilentMp3Frames(0.8, 24000, 2, 3);
  // Prepend fake ID3v2 tag (10-byte header + 16-byte payload) & append ID3v1 tag (128 bytes)
  const fakeId3v2 = Buffer.alloc(26, 0);
  fakeId3v2.write('ID3', 0, 'ascii');
  fakeId3v2[3] = 3;
  fakeId3v2[9] = 16;
  const fakeId3v1 = Buffer.alloc(128, 0);
  fakeId3v1.write('TAG', 0, 'ascii');
  const wrappedMp3 = Buffer.concat([fakeId3v2, silenceA.bytes, silenceB.bytes, fakeId3v1]);
  const parsedMp3 = inspectAndCleanMp3(wrappedMp3);
  assert.ok(parsedMp3.frameCount >= 70, `Expected >= 70 MPEG frames, got ${parsedMp3.frameCount}`);
  assert.ok(
    Math.abs(parsedMp3.durationSeconds - (silenceA.durationSeconds + silenceB.durationSeconds)) < 0.005,
    `Expected exact sample duration, got ${parsedMp3.durationSeconds}`,
  );
  assert.equal(parsedMp3.framesBytes.byteLength, silenceA.bytes.byteLength + silenceB.bytes.byteLength);

  process.env.R2_ACCOUNT_ID = 'demoaccount123';
  process.env.R2_ACCESS_KEY_ID = 'demokey';
  process.env.R2_SECRET_ACCESS_KEY = 'demosecret';
  process.env.R2_BUCKET_NAME = 'soditec-media';
  const signedUrl = r2PresignedGetUrl('media/lecture-01.mp3', 900);
  assert.ok(signedUrl?.startsWith('https://demoaccount123.r2.cloudflarestorage.com/soditec-media/media/lecture-01.mp3?'));
  assert.ok(signedUrl?.includes('X-Amz-Signature='));
  delete process.env.R2_ACCOUNT_ID;
  delete process.env.R2_ACCESS_KEY_ID;
  delete process.env.R2_SECRET_ACCESS_KEY;
  delete process.env.R2_BUCKET_NAME;

  // 3. Full 3-Gate Teacher-Guided Course Pipeline:
  //    Gate 1 (PDF -> Plan Review) -> Gate 2 (Carbon Scripts -> Script Review) -> Gate 3 (VBee + 60fps Whiteboard)
  process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN = '1';
  process.env.ROLEFLIP_FORCE_LOCAL_TTS = '1';

  const syllabus = buildSyllabusPdf([
    'Course Syllabus: Data Structures and Algorithms IT3011',
    'Chapter 1: Arrays, Linked Lists, and Complexity Analysis O(n log n)',
    'Chapter 2: Trees, Graphs, Shortest Paths, and Dynamic Programming',
    'Chapter 3: Hashing, Heaps, Priority Queues, and Amortized Analysis',
    'Assessment: Socratic checkpoints, debugging traps, and step-by-step worked examples.',
  ]);

  const localAutoJob = await startSyllabusCourseJob({ file: syllabus, ownerId: hustLecturer.id });
  await waitForCourseJob(localAutoJob.id);
  assert.ok(getCourseJob(localAutoJob.id).totalLessons < 10, 'A short syllabus should produce a short local plan');

  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const proposedCounts = [7, 29, 37];
  try {
    delete process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN;
    process.env.GEMINI_API_KEY = 'mock-course-planner';
    globalThis.fetch = async (request, init) => {
      if (!String(request).startsWith('https://generativelanguage.googleapis.com/')) {
        return originalFetch(request, init);
      }
      const count = proposedCounts.shift() ?? 0;
      const output = {
        title: 'Cấu trúc dữ liệu',
        code: 'IT3011',
        chapters: [{
          title: 'Kiến thức nền tảng',
          lessons: Array.from({ length: count }, (_, index) => ({
            title: `Chủ đề ${index + 1}`,
            summary: 'Giải thích và thực hành trên bảng trắng.',
            keyTopics: ['Thuật toán', 'Ví dụ'],
          })),
        }],
      };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }] });
    };

    const autoJob = await startSyllabusCourseJob({ file: syllabus, ownerId: hustLecturer.id });
    await waitForCourseJob(autoJob.id);
    assert.equal(getCourseJob(autoJob.id).totalLessons, 7);

    const lessonCountRange = { min: 30, max: 40 };
    const rangedJob = await startSyllabusCourseJob({ file: syllabus, ownerId: hustLecturer.id, lessonCountRange });
    await waitForCourseJob(rangedJob.id);
    const rangedPlan = getCourseJob(rangedJob.id);
    assert.equal(rangedPlan.status, 'plan_review', rangedPlan.error);
    assert.deepEqual(rangedPlan.lessonCountRange, lessonCountRange);
    assert.equal(rangedPlan.totalLessons, 37, 'Retry the out-of-range plan and retain every lecture');
    assert.equal(proposedCounts.length, 0);

    globalThis.fetch = async () => new Response(null, { status: 402 });
    const quotaJob = await startSyllabusCourseJob({ file: syllabus, ownerId: hustLecturer.id, autonomous: true });
    await waitForCourseJob(quotaJob.id);
    const blocked = getCourseJob(quotaJob.id);
    assert.equal(blocked.status, 'failed');
    assert.match(blocked.error || '', /402/);
    assert.equal(blocked.proposedPlan, undefined);
    assert.deepEqual(getJobDraftScripts(quotaJob.id), []);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    process.env.ROLEFLIP_FORCE_LOCAL_COURSE_GEN = '1';
  }

  // GATE 1: Upload Syllabus PDF -> Pauses at `plan_review` with suggested Chapters & Lectures
  const startedJob = await startSyllabusCourseJob({
    file: syllabus,
    ownerId: hustLecturer.id,
    targetLessonCount: 4,
    customTitle: 'Cấu trúc dữ liệu & Giải thuật AI',
    courseCode: 'IT3011AI',
  });
  await waitForCourseJob(startedJob.id);

  const planReviewJob = getCourseJob(startedJob.id);
  assert.equal(planReviewJob.status, 'plan_review', planReviewJob.error);
  assert.ok(planReviewJob.proposedPlan, 'Expected proposedPlan at Gate 1');
  assert.equal(planReviewJob.lessons.length, 0, 'Must NOT voice lessons before Gate 1 & Gate 2 approval');
  const totalProposed = planReviewJob.proposedPlan.chapters.reduce((s, c) => s + c.lessons.length, 0);
  assert.equal(totalProposed, 4);

  // Teacher customizes the structure: keeps only 2 lectures and edits the first lecture title
  let kept = 0;
  const customizedPlan = {
    ...planReviewJob.proposedPlan,
    chapters: planReviewJob.proposedPlan.chapters.map((ch) => ({
      ...ch,
      lessons: ch.lessons.map((lec) => {
        kept++;
        if (kept === 1) {
          return { ...lec, title: 'Độ phức tạp thuật toán Big-O (Đã duyệt)', included: true };
        }
        return { ...lec, included: kept <= 2 };
      }),
    })),
  };

  // GATE 2: Approve Structure -> Gemini Carbon authors full Whiteboard Scripts & Transcripts -> Pauses at `script_review`
  approveCoursePlanJob(startedJob.id, { plan: customizedPlan });
  await waitForCourseJob(startedJob.id);

  const scriptReviewJob = getCourseJob(startedJob.id);
  assert.equal(scriptReviewJob.status, 'script_review', scriptReviewJob.error);
  assert.equal(scriptReviewJob.lessons.length, 0, 'Must NOT call VBee before teacher approves transcripts');

  const draftScripts = getJobDraftScripts(startedJob.id);
  assert.equal(draftScripts.length, 2);
  assert.equal(draftScripts[0].title, 'Độ phức tạp thuật toán Big-O (Đã duyệt)');
  assert.ok(
    draftScripts[0].script.boards.some((b) => b.kind === 'theory') &&
      draftScripts[0].script.boards.some((b) => b.kind === 'example'),
    'Script must teach theory in detail first, then worked examples',
  );
  assert.ok(
    draftScripts[0].script.boards.findIndex((b) => b.kind === 'theory') <
      draftScripts[0].script.boards.findIndex((b) => b.kind === 'example'),
  );

  // Teacher edits a spoken transcript line at Gate 2 BEFORE spending VBee voiceover!
  const teacherEditedNarration =
    'Chào các em, hôm nay thầy trò mình cùng mổ xẻ bản chất tiệm cận Big-O qua từng nét vẽ trên bảng trắng.';
  draftScripts[0].script.boards[0].steps[0].narration = teacherEditedNarration;

  // GATE 3: Approve Scripts -> VBee Voiceover + Pure-TS MP3 Stitch + 60fps Interactive Whiteboard Assembly
  approveCourseScriptsJob(startedJob.id, { draftScripts });
  await waitForCourseJob(startedJob.id);

  const completedJob = getCourseJob(startedJob.id);
  assert.equal(completedJob.status, 'completed', completedJob.error);
  assert.equal(completedJob.lessons.length, 2);
  assert.ok(completedJob.courseId);

  // Draft course must stay hidden from the homepage (`/`) until published
  assert.equal(isCoursePublic(getLMSCourse(completedJob.courseId!)), false);
  assert.ok(!listPublishedLMSCourses().some((c) => c.id === completedJob.courseId));

  // Verify lecturer received unread notifications & can mark read
  const notifs = listNotificationsFor(hustLecturer.id, true);
  assert.ok(notifs.length >= 1);
  assert.equal(notifs[0].read, false);
  assert.match(notifs[0].title, /Cấu trúc dữ liệu & Giải thuật AI/);
  markNotificationsRead(hustLecturer.id, true, notifs[0].id);
  assert.equal(
    listNotificationsFor(hustLecturer.id, true).find((n) => n.id === notifs[0].id)?.read,
    true,
  );

  // Verify generated Interactive Whiteboard Lesson & MP3 audio stream
  const firstLesson = getLesson(completedJob.lessons[0].lessonId);
  assert.equal(firstLesson.published, false);
  assert.equal(firstLesson.video.kind, 'whiteboard');
  assert.ok(firstLesson.video.src.endsWith('.mp3'));
  assert.equal(firstLesson.segments[0].text, teacherEditedNarration);
  assert.ok(firstLesson.whiteboard);
  assert.ok(
    firstLesson.stepTimings &&
      firstLesson.stepTimings.length === firstLesson.segments.length,
    'Every spoken segment must map 1-to-1 to a 60fps whiteboard stroke timing',
  );
  assert.ok(
    firstLesson.boardEnds &&
      firstLesson.boardEnds.length === firstLesson.whiteboard.boards.length,
  );

  const mp3FileName = path.basename(firstLesson.video.src);
  const mp3Bytes = await readFile(path.join(mediaDirectory(), mp3FileName));
  const mp3Check = inspectAndCleanMp3(mp3Bytes);
  assert.ok(mp3Check.durationSeconds >= 5, `Expected valid MP3 narration, got ${mp3Check.durationSeconds}s`);
  assert.ok(Math.abs(mp3Check.durationSeconds - firstLesson.duration) < 0.25);

  // Case A: Editing ONLY Checkpoints (adding a checkpoint & editing prompt) does NOT regenerate voiceover
  const editable = getLesson(firstLesson.id);
  const originalAudioSrc = editable.video.src;
  const withEditedCheckpoints = parseLesson(
    {
      ...editable,
      checkpoints: [
        ...editable.checkpoints.map((c, idx) =>
          idx === 0 ? { ...c, prompt: 'Câu hỏi đã được giảng viên tinh chỉnh trực tiếp.' } : c,
        ),
        {
          id: 'cp-added-extra',
          at: Math.max(1, Number((editable.duration - 0.5).toFixed(2))),
          reviewStart: 0,
          mode: 'teach',
          title: 'Điểm dừng bổ sung',
          prompt: 'Hãy tóm tắt toàn bộ bài học bằng lời của em.',
          note: 'Nêu đủ ý chính.',
        },
      ],
      published: false,
    },
    editable.id,
  );
  const savedCpEdit = saveLesson(withEditedCheckpoints, false);
  assert.equal(savedCpEdit.video.src, originalAudioSrc);
  assert.equal(savedCpEdit.checkpoints.length, editable.checkpoints.length + 1);

  // Case B: Editing Transcript after generation blocks direct publish until audio is re-voiced
  const modifiedSegments = savedCpEdit.segments.map((s, idx) =>
    idx === 0 ? { ...s, text: s.text + ' Đây là câu giảng mới được giảng viên bổ sung sau khi nghe thử.' } : s,
  );
  assert.throws(
    () =>
      parseLesson(
        {
          ...savedCpEdit,
          segments: modifiedSegments,
          published: true,
        },
        savedCpEdit.id,
      ),
    (e: unknown) => e instanceof AppError && e.status === 409,
  );

  const draftWithDirtyTranscript = saveLesson(
    parseLesson(
      {
        ...savedCpEdit,
        segments: modifiedSegments,
        published: false,
      },
      savedCpEdit.id,
    ),
    false,
  );
  assert.throws(
    () => publishGeneratedCourseJob(startedJob.id),
    (e: unknown) => e instanceof AppError && e.status === 409,
  );

  // Regenerate whiteboard voiceover from edited transcript -> hits per-step TTS cache & unlocks publishing!
  const regenerated = await regenerateLessonVideoFromTranscript({
    lessonId: draftWithDirtyTranscript.id,
    segments: draftWithDirtyTranscript.segments,
    checkpoints: draftWithDirtyTranscript.checkpoints,
    ownerId: hustLecturer.id,
  });
  assert.equal(regenerated.video.kind, 'whiteboard');
  assert.notEqual(regenerated.video.src, originalAudioSrc);
  assert.ok(regenerated.segments[0].text.includes('bổ sung sau khi nghe thử'));

  // Publish entire course -> now appears on Homepage (`listPublishedLMSCourses()`)!
  const publishedResult = publishGeneratedCourseJob(startedJob.id);
  assert.equal(publishedResult.publishedLessons.length, 2);
  assert.ok(publishedResult.publishedLessons.every((l) => l.published));
  const lmsCourse = getLMSCourse(completedJob.courseId!);
  assert.equal(lmsCourse.published, true);
  assert.ok(
    lmsCourse.sections.every((sec) =>
      sec.subsections.every((sub) => sub.units.every((u) => u.published)),
    ),
  );
  assert.ok(
    listPublishedLMSCourses().some((c) => c.id === completedJob.courseId),
    'Published course must appear on Homepage',
  );

  // 4. Individual Learner Report + Auto-Delivery to Lecturer/Admin Dashboard Feed
  const pubLesson = getLesson(publishedResult.publishedLessons[0].id);
  const learnerOwner = `user:${sisStudent.id}`;
  let stuSession = startSession(pubLesson.id, sisStudent.name, learnerOwner, {
    userId: sisStudent.id,
    userEmail: sisStudent.email,
  });
  for (const [idx, cp] of pubLesson.checkpoints.entries()) {
    stuSession = recordTurn(
      learnerOwner,
      stuSession.id,
      `req-${idx + 1}`,
      {
        checkpointId: cp.id,
        answer:
          idx === 0
            ? 'Ví dụ thực tế tìm tên trong danh bạ: chia đôi danh sách giúp giảm một nửa số bước tìm kiếm.'
            : 'Đã giải thích đúng bằng lời riêng của sinh viên.',
        evaluation: {
          status: 'understood',
          feedback: 'Giải thích sâu sắc kèm ví dụ tốt!',
          evidence: 'Lời giảng 00:00–00:10',
          engine: 'local',
          transcriptSimilarity: 18,
          deepeningAsked: idx === 0,
        },
      },
      stuSession.turns.length,
    );
  }
  const finishedStu = finishSession(stuSession.id, learnerOwner);
  const metrics = computePersonalReportMetrics(pubLesson, finishedStu);
  assert.equal(metrics.masteryScore, 100);
  assert.equal(metrics.roteFlagsCount, 0);
  assert.equal(metrics.deepeningResolvedCount, 1);
  attachPersonalReport(finishedStu.id, {
    ...metrics,
    aiTakeaway: 'Hùng đã tự lấy ví dụ thực tế rất tốt và nắm vững bản chất bài học.',
    sentToTeacherAt: new Date().toISOString(),
  });

  // Learner can view their personal report (even from a new browser via userId!)
  const learnerReports = listLearnerFinishedSessions('different-browser-cookie', sisStudent.id);
  assert.equal(learnerReports.length, 1);
  assert.equal(learnerReports[0].session.personalReport?.masteryScore, 100);

  // Lecturer / Admin Dashboard receives the report automatically in real-time feed
  const adminFeed = listAllRecentFinishedReports(10);
  assert.ok(adminFeed.some((r) => r.session.id === finishedStu.id && r.session.userEmail === sisStudent.email));

  // 5. Verify all seeded Whiteboard Demo lessons have >= 3 boards and NEVER auto-pause right after Slide 1
  for (const demoLesson of dsaLessons) {
    assert.ok(
      (demoLesson.whiteboard?.boards.length ?? 0) >= 3,
      `Expected >= 3 boards on ${demoLesson.id}`,
    );
    assert.ok(
      demoLesson.boardEnds && demoLesson.checkpoints[0].at > demoLesson.boardEnds[0],
      `First checkpoint on ${demoLesson.id} must allow Slide 1 -> Slide 2 transition without immediate pause`,
    );
  }

  // 6. Verify Cloud Interrupted Voicing Resume (simulating user leaving page mid-voicing & returning)
  const resumeSyllabus = buildSyllabusPdf([
    'Linear Algebra MI1144E Syllabus',
    'Chapter 1: Matrices, Determinants, and Eigenvalues',
    'Chapter 2: Vector Spaces and Diagonalization',
  ]);
  const rJob = await startSyllabusCourseJob({
    file: resumeSyllabus,
    ownerId: hustLecturer.id,
    targetLessonCount: 2,
    customTitle: 'Đại số Tuyến tính Cloud Resume',
    courseCode: 'MI1144E',
  });
  await waitForCourseJob(rJob.id);
  approveCoursePlanJob(rJob.id);
  await waitForCourseJob(rJob.id);
  approveCourseScriptsJob(rJob.id);
  await waitForCourseJob(rJob.id);

  const doneBeforeInterrupt = getCourseJob(rJob.id);
  assert.equal(doneBeforeInterrupt.status, 'completed');
  assert.equal(doneBeforeInterrupt.lessons.length, 2);
  const preservedFirstLessonId = doneBeforeInterrupt.lessons[0].lessonId;

  // Simulate serverless interruption at 1/2 voiced lessons (`status = 'failed'` or stalled with 1 lesson saved)
  const { db: rawDb } = await import('../lib/store');
  const interruptedSnapshot = {
    ...doneBeforeInterrupt,
    status: 'failed' as const,
    completedLessons: 1,
    percent: 79,
    lessons: [doneBeforeInterrupt.lessons[0]],
    error: 'Simulated Cloud Run container pause on page exit',
  };
  rawDb()
    .prepare('UPDATE course_jobs SET data = ? WHERE id = ?')
    .run(JSON.stringify(interruptedSnapshot), rJob.id);

  resumeCourseJob(rJob.id);
  await waitForCourseJob(rJob.id);

  const resumedFinal = getCourseJob(rJob.id);
  assert.equal(resumedFinal.status, 'completed', resumedFinal.error);
  assert.equal(resumedFinal.lessons.length, 2);
  assert.equal(
    resumedFinal.lessons[0].lessonId,
    preservedFirstLessonId,
    'Already-voiced Lesson 1 must be preserved without re-voicing on resume',
  );

  // 7. Verify LaTeX -> Unicode Math Typography Converter on Whiteboard formulas & literal LaTeX course protection
  assert.equal(
    formatMathForWhiteboard('A \\cup B = \\{x \\mid x \\in A \\lor x \\in B\\}'),
    'A ∪ B = {x | x ∈ A ∨ x ∈ B}',
  );
  assert.equal(
    formatMathForWhiteboard('$A \\cup B = \\{x | x \\in A \\lor x \\in B\\}$'),
    'A ∪ B = {x | x ∈ A ∨ x ∈ B}',
  );
  assert.equal(
    formatMathForWhiteboard('\\emptyset \\subset A, \\forall x \\in \\mathbb{R}^n, A^{-1}'),
    '∅ ⊂ A, ∀ x ∈ ℝⁿ, A⁻¹',
  );
  assert.equal(
    formatMathForWhiteboard('x_i = \\frac{\\det(A_i)}{\\det(A)}'),
    'xᵢ = det(Aᵢ)/det(A)',
  );
  assert.equal(
    formatMathForWhiteboard('\\documentclass[12pt]{article}'),
    '\\documentclass[12pt]{article}',
    'Literal LaTeX document commands must remain untouched when teaching LaTeX',
  );
}

if (process.argv.includes('--run-isolated')) {
  runSuite().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  test('Auth (Email, Gmail, HUST/SIS SSO), Pure-TS MP3/R2 engine, 3-Gate AI Whiteboard Course Pipeline, and Selective Regeneration', () => {
    const folder = mkdtempSync(join(tmpdir(), 'roleflip-gen-test-'));
    try {
      const res = spawnSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--run-isolated'],
        {
          env: { ...process.env, ROLEFLIP_DATA_DIR: folder },
          encoding: 'utf8',
          windowsHide: true,
          timeout: 420_000,
        },
      );
      if (res.error) throw res.error;
      assert.equal(res.status, 0, res.stderr + '\n' + res.stdout);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
