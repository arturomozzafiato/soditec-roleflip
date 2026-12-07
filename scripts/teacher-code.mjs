import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
const root = resolve(process.env.ROLEFLIP_DATA_DIR || '.roleflip-data');
mkdirSync(root, { recursive: true });
const db = new DatabaseSync(resolve(root, 'roleflip.sqlite'));
db.exec(
  'PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
);
db.prepare('INSERT OR IGNORE INTO config VALUES (?,?)').run(
  'teacher-code',
  randomBytes(24).toString('base64url'),
);
console.log('Mã giảng viên trên máy này / Local teacher code');
console.log(
  process.env.ROLEFLIP_TEACHER_CODE ||
    db.prepare('SELECT v FROM config WHERE k=?').get('teacher-code').v,
);
db.close();
