import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { Segment } from './types';

type Input = { file: string } | { audio: string; terms: string };
type Result = { text: string; duration: number; segments: Segment[] };
export class LocalSpeechError extends Error {
  constructor(
    message: string,
    readonly status = 503,
  ) {
    super(message);
  }
}

function command() {
  const windowsLauncher = process.platform === 'win32' && !process.env.ROLEFLIP_PYTHON;
  const binary = process.env.ROLEFLIP_PYTHON || (windowsLauncher ? 'py' : 'python3');
  const args = [
    ...(windowsLauncher ? ['-3'] : []),
    '-u',
    path.join(process.cwd(), 'scripts', 'transcribe-local.py'),
  ];
  return { binary, args };
}
const unavailable = () =>
  new LocalSpeechError(
    'Chưa có Whisper cục bộ sẵn sàng. Bạn có thể dùng lời giảng có mốc hoặc nhập chữ.',
  );

function startWorker() {
  const { binary, args } = command();
  const child = spawn(binary, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const lines = createInterface({ input: child.stdout });
  let onReady!: () => void;
  let bootFailed!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    onReady = resolve;
    bootFailed = reject;
  });
  let active: { id: number; resolve: (value: Result) => void; reject: (error: Error) => void } | null =
    null;
  let sequence = 0;
  let timer: NodeJS.Timeout;
  let dead = false;
  const stop = () => {
    // Windows' py launcher can own a separate interpreter. EOF releases that process too.
    child.stdin.end();
    child.kill();
  };
  function scheduleStop(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(stop, ms);
    timer.unref();
  }
  function close() {
    if (dead) return;
    dead = true;
    clearTimeout(timer);
    process.off('exit', stop);
    const error = unavailable();
    bootFailed(error);
    active?.reject(error);
    active = null;
    lines.close();
  }
  process.once('exit', stop);
  child.once('error', close);
  child.once('close', close);
  child.stdin.on('error', () => {
    stop();
    close();
  });
  scheduleStop(90_000);
  lines.on('line', (line) => {
    try {
      const message = JSON.parse(line);
      if ('ready' in message) {
        if (!message.ready) {
          stop();
          close();
          return;
        }
        scheduleStop(180_000);
        onReady();
      } else if (active && active.id === message.id) {
        scheduleStop(180_000);
        if (message.error) active.reject(new LocalSpeechError(message.error, 422));
        else
          active.resolve({ text: message.text, duration: message.duration, segments: message.segments });
        active = null;
      }
    } catch {
      stop();
      close();
    }
  });
  async function request(input: Input): Promise<Result> {
    await ready;
    if (dead) throw unavailable();
    if (active)
      throw new LocalSpeechError(
        'Whisper cục bộ đang nhận dạng lượt khác. Hãy thử lại sau giây lát.',
        429,
      );
    const id = ++sequence;
    scheduleStop('file' in input ? 600_000 : 85_000);
    return new Promise((resolve, reject) => {
      active = { id, resolve, reject };
      child.stdin.write(JSON.stringify({ id, ...input }) + '\n');
    });
  }
  return {
    get dead() {
      return dead;
    },
    ready,
    request,
  };
}

type State = { worker?: ReturnType<typeof startWorker>; probe?: Promise<boolean>; checked: number; available?: boolean };
const globalRef = globalThis as typeof globalThis & { roleflipLocalSpeech?: State };
function state() {
  return (globalRef.roleflipLocalSpeech ??= { checked: 0 });
}
function worker() {
  const local = state();
  if (!local.worker || local.worker.dead) local.worker = startWorker();
  return local.worker;
}

export async function localSpeechAvailable(): Promise<boolean> {
  if (process.env.ROLEFLIP_LOCAL_WHISPER === '0') return false;
  const local = state();
  const recheckMs = local.available === false ? 1_800_000 : 120_000;
  if (!local.probe || Date.now() - local.checked > recheckMs) {
    local.checked = Date.now();
    const { binary, args } = command();
    local.probe = promisify(execFile)(binary, [...args, '--probe'], { timeout: 5000, windowsHide: true })
      .then(({ stdout }) => JSON.parse(stdout).available === true)
      .catch(() => false);
  }
  const available = await local.probe;
  local.available = available;
  if (available) {
    // Load while the learner enters their name and watches the opening segment.
    void worker().ready.catch(() => {
      local.probe = Promise.resolve(false);
      local.available = false;
      local.checked = Date.now();
    });
  }
  return available;
}

export async function localTranscription(input: { file: string } | { audio: Blob; terms: string }) {
  if (!(await localSpeechAvailable())) throw unavailable();
  if ('file' in input) return worker().request(input);
  const audio = Buffer.from(await input.audio.arrayBuffer()).toString('base64');
  return worker().request({ audio, terms: input.terms.slice(0, 200) });
}
