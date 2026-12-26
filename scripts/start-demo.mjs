import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

const base = fileURLToPath(new URL('../', import.meta.url));
const envFile = resolve(base, '.env.local');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const port = process.env.PORT || '3167';
const building = process.argv.includes('--build');
const forceDev = process.argv.includes('--dev');
const mode = !forceDev && existsSync(resolve(base, '.next-roleflip-demo/BUILD_ID')) ? 'start' : 'dev';
const env = {
  ...process.env,
  PORT: port,
  ROLEFLIP_DEMO: '1',
  ROLEFLIP_R2_DB_SYNC: '0',
  ROLEFLIP_AUDIENCE: process.env.ROLEFLIP_AUDIENCE || 'adults',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  GEMINI_AUTHOR_MODEL: process.env.GEMINI_AUTHOR_MODEL || 'gemini-3.5-flash',
  GEMINI_SYLLABUS_MODEL: process.env.GEMINI_SYLLABUS_MODEL || 'gemini-3.5-flash',
  ROLEFLIP_DATA_DIR: resolve(base, '.roleflip-demo-data'),
};
let bridge;
if (!building && env.VBEE_APP_ID && env.VBEE_API_TOKEN && env.ROLEFLIP_VBEE_LIVE === '1') {
  const bridgePort = env.ROLEFLIP_VBEE_PORT || '3168';
  env.ROLEFLIP_VBEE_BRIDGE_SECRET = randomBytes(32).toString('hex');
  env.ROLEFLIP_VBEE_BRIDGE_URL = 'ws://127.0.0.1:' + bridgePort + '/stt';
  bridge = spawn(process.execPath, [resolve(base, 'scripts/vbee-bridge.mjs')], { cwd: base, stdio: 'inherit', env });
}
const args = building ? ['build'] : [mode, '-H', '127.0.0.1', '-p', port];
const child = spawn(process.execPath, [resolve(base, 'node_modules/next/dist/bin/next'), ...args], {
  cwd: base,
  stdio: 'inherit',
  env,
});
child.on('error', (err) => {
  console.error(err.message);
  bridge?.kill();
  process.exitCode = 1;
});
child.on('exit', (code) => {
  bridge?.kill();
  process.exitCode = code ?? 1;
});
