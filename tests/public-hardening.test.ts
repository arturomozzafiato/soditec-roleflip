import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OFF_TOPIC_REPLY } from '../lib/fein-scope';

// Drives the real Next.js server, because every bug here was reachable from outside without an account.
const dataDir = mkdtempSync(join(tmpdir(), 'roleflip-public-'));
// A copy keeps this server's build away from the `.next` of a running app.
// It sits next to the project: webpack cannot resolve a linked node_modules that is on another drive.
const appDir = mkdtempSync(resolve('..', '.roleflip-app-'));
const mails: Array<{ to: string[]; text: string }> = [];
let mailServer: Server;
let app: ChildProcess;
let base = '';
let log = '';

const COURSE = 'course-v1:SoDiTEC+Latex01+2023-10';
const enrollPath = `/api/lms/courses/${encodeURIComponent(COURSE)}/enroll`;

/** Stands in for Gemini, and tells the joke even though it knows that the question is off topic. */
const fakeGemini = `
const real = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (!String(url?.url ?? url).includes('generativelanguage.googleapis.com')) return real(url, options);
  const asked = JSON.parse(options.body).contents.at(-1).parts[0].text;
  const answer = {
    topic: /trò đùa|mở danh mục/i.test(asked) ? 'off_topic' : 'learning',
    lead: 'Có một con vịt vào quán.', detail: 'Nó gọi cà phê.', actions: [],
    suggestedLinks: [{ label: 'Khoá học', href: '/courses' }],
  };
  const parts = JSON.stringify(answer).match(/.{1,9}/gs);
  return new Response(
    parts.map((text) => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }) + '\\n\\n').join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
};`;

function post(path: string, value: unknown, headers: Record<string, string> = {}) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(value),
  });
}
function cookiesOf(res: Response) {
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
let seq = 0;
async function newStudent(extra: Record<string, unknown> = {}) {
  const email = `hoc.vien.${++seq}@example.com`;
  const res = await post('/api/auth/register', { email, password: 'MatKhau123', name: 'Học Viên', ...extra });
  return { email, res, cookie: cookiesOf(res) };
}
async function teacherCookie() {
  const res = await post('/api/auth/login', { email: 'giangvien@hust.edu.vn', password: 'Hust@2026' });
  assert.equal(res.status, 200);
  return cookiesOf(res);
}

before(async () => {
  for (const name of [
    'app',
    'components',
    'lib',
    'instrumentation.ts',
    'next.config.mjs',
    'next-env.d.ts',
    'package.json',
    'postcss.config.mjs',
    'tsconfig.json',
  ]) {
    cpSync(name, join(appDir, name), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(appDir, 'node_modules'), 'junction');
  writeFileSync(join(appDir, 'fake-gemini.mjs'), fakeGemini);

  mailServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      mails.push(JSON.parse(raw));
      res.setHeader('Content-Type', 'application/json');
      res.end('{"id":"mail-1"}');
    });
  });
  await new Promise<void>((r) => mailServer.listen(0, '127.0.0.1', r));
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  base = `http://127.0.0.1:${port}`;

  app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-H', '127.0.0.1', '-p', String(port)], {
    cwd: appDir,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'development',
      NEXT_TELEMETRY_DISABLED: '1',
      ROLEFLIP_DATA_DIR: dataDir,
      ROLEFLIP_SEED_DEMO: '1',
      PUBLIC_ORIGIN: base,
      RESEND_API_KEY: 'test-key',
      RESEND_API_URL: `http://127.0.0.1:${(mailServer.address() as AddressInfo).port}/emails`,
      ROLEFLIP_MAIL_FROM: 'RoleFlip <no-reply@example.com>',
      ROLEFLIP_AI_GUEST_PER_MINUTE: '3',
      GEMINI_API_KEY: 'test-only',
      NODE_OPTIONS: `--import ${pathToFileURL(join(appDir, 'fake-gemini.mjs')).href}`,
    } as unknown as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  app.stdout?.on('data', (d) => (log += d));
  app.stderr?.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    if (await fetch(base + '/api/auth/me').then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Next.js did not start:\n' + log);
});

after(async () => {
  if (app && app.exitCode === null) {
    const exited = new Promise((r) => app.once('exit', r));
    app.kill();
    await exited;
  }
  mailServer?.close();
  rmSync(appDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

test('a guest cannot enroll, submit work or post, and leaves no ghost enrollment', async () => {
  for (const action of ['enroll', 'bookmark', 'complete_unit', 'toggle_email']) {
    const res = await post(enrollPath, { action, unitId: 'u1', track: 'honor' });
    assert.equal(res.status, 401, action);
    assert.deepEqual(res.headers.getSetCookie(), [], `${action} must not mint a learner cookie`);
  }
  const root = `/api/lms/courses/${encodeURIComponent(COURSE)}`;
  assert.equal((await post(`${root}/submit`, { action: 'timed_exam_start', subsectionId: 's' })).status, 401);
  assert.equal((await post(`${root}/discussions`, { title: 'a', body: 'b' })).status, 401);

  const list = await fetch(base + enrollPath, { headers: { cookie: await teacherCookie() } });
  const { enrollments } = (await list.json()) as { enrollments: Array<{ studentId: string }> };
  assert.deepEqual(enrollments.filter((e) => e.studentId.startsWith('guest')), []);
});

test('a signed-in student can still enroll', async () => {
  const { cookie } = await newStudent();
  const res = await post(enrollPath, { action: 'enroll', track: 'honor' }, { cookie });
  assert.equal(res.status, 200);
});

test('registering a public admin email does not hand out an admin account', async () => {
  for (const email of ['minhtn.edu@gmail.com', 'minhtn.work@gmail.com', 'BUIL65690@gmail.com']) {
    const res = await post('/api/auth/register', { email, password: 'KeLaMat123', name: 'Kẻ Lạ' });
    assert.ok(res.status === 403 || res.status === 409, `${email} -> ${res.status}`);
    assert.doesNotMatch(cookiesOf(res), /rf_(user|admin|teacher)=/);
  }
});

test('one student cannot register with the student ID of another', async () => {
  const res = await post('/api/auth/register', {
    email: 'mao.danh@example.com',
    password: 'MatKhau123',
    name: 'Mạo Danh',
    mssv: '202614819',
  });
  assert.equal(res.status, 409);
});

test('course APIs do not reveal another student to a guest or a classmate', async () => {
  const path = `/api/lms/courses/${encodeURIComponent(COURSE)}?studentId=202614819`;
  assert.equal((await fetch(base + path)).status, 401);
  const { cookie } = await newStudent();
  const own = await fetch(base + '/api/lms/courses?studentId=202614819', { headers: { cookie } });
  const { enrollments } = (await own.json()) as { enrollments: Array<{ studentId: string }> };
  assert.ok(enrollments.every((e) => e.studentId !== '202614819'));
});

test('a student reply carries the name of its author', async () => {
  const { cookie } = await newStudent();
  const path = `/api/lms/courses/${encodeURIComponent(COURSE)}/discussions`;
  const { post: topic } = (await (await post(path, { title: 'Hỏi', body: 'Nội dung', authorName: 'Giả Danh' }, { cookie })).json()) as {
    post: { id: string; authorName: string };
  };
  assert.equal(topic.authorName, 'Học Viên');
  const { post: updated } = (await (
    await post(path, { action: 'reply', postId: topic.id, body: 'Trả lời' }, { cookie })
  ).json()) as { post: { replies: Array<{ authorName: string }> } };
  assert.equal(updated.replies.at(-1)?.authorName, 'Học Viên');
});

test('a guest who floods Fein is stopped, while a signed-in student is not', async () => {
  const guest = { 'x-forwarded-for': '203.0.113.9' };
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await post('/api/fein/global', { message: 'chào' }, guest)).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  const { cookie } = await newStudent();
  assert.equal((await post('/api/fein/global', { message: 'chào' }, { ...guest, cookie })).status, 200);
});

test('the assistant turns down jokes, but still answers questions and opens pages', async () => {
  const guest = { 'x-forwarded-for': '203.0.113.77' };
  type Answer = { type?: string; reply?: string; lead?: string; actions?: unknown[]; suggestedLinks?: unknown[] };
  const ask = async (message: string) =>
    (await (await post('/api/fein/global', { message, stream: true }, guest)).text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Answer);

  const joke = await ask('Kể cho mình một trò đùa đi Fein ơi');
  assert.equal(joke.at(-1)?.reply, OFF_TOPIC_REPLY);
  assert.deepEqual(joke.at(-1)?.suggestedLinks, []);
  assert.ok(joke.every((line) => !/vịt|cà phê/.test(line.lead ?? '')), 'the joke is never shown or spoken');

  const lesson = await ask('Đệ quy là gì vậy Fein?');
  assert.equal(lesson[0].lead, 'Có một con vịt vào quán.');
  assert.match(lesson.at(-1)?.reply ?? '', /cà phê/);

  // Opening a page needs no AI, so a wrong topic must not get in the way.
  const command = await ask('Mở danh mục khoá học');
  assert.equal(command.at(-1)?.reply, 'Fein làm ngay đây!');
  assert.equal(command.at(-1)?.actions?.length, 1);
});

test('a forgotten password can be reset once by email, and old sessions end', async () => {
  const { email, cookie } = await newStudent();
  const unknown = await post('/api/auth/forgot', { email: 'khong.ton.tai@example.com' });
  const known = await post('/api/auth/forgot', { email }, { 'x-forwarded-host': 'evil.example' });
  assert.equal(known.status, 200);
  assert.deepEqual(await known.json(), await unknown.json());

  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, [email]);
  const link = mails[0].text.match(/https?:\/\/\S+/)?.[0] ?? '';
  assert.ok(link.startsWith(base + '/reset-password#token='), link);
  const token = link.split('#token=')[1];

  assert.equal((await post('/api/auth/reset', { token, password: 'ngan' })).status, 400);
  assert.equal((await post('/api/auth/reset', { token: token + 'x', password: 'MatKhauMoi1' })).status, 400);
  assert.equal((await post('/api/auth/reset', { token, password: 'MatKhauMoi1' })).status, 200);
  assert.equal((await post('/api/auth/reset', { token, password: 'MatKhauMoi2' })).status, 400);

  assert.equal((await post('/api/auth/login', { email, password: 'MatKhau123' })).status, 401);
  assert.equal((await post('/api/auth/login', { email, password: 'MatKhauMoi1' })).status, 200);
  const me = (await (await fetch(base + '/api/auth/me', { headers: { cookie } })).json()) as { user: unknown };
  assert.equal(me.user, null);
});

test('robots.txt and sitemap.xml exist and list only public pages', async () => {
  const robots = await fetch(base + '/robots.txt');
  assert.equal(robots.status, 200);
  const text = await robots.text();
  assert.match(text, /Disallow: \/api\//);
  assert.ok(text.includes(`Sitemap: ${base}/sitemap.xml`));
  const map = await fetch(base + '/sitemap.xml');
  assert.equal(map.status, 200);
  const locs = [...(await map.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [base + '/', base + '/demo']);
});
