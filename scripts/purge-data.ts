import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// Load .env.local so R2 credentials and encryption key match production
const envPath = path.resolve(process.cwd(), '.env.local');
if (existsSync(envPath)) {
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

async function main() {
  if (!process.argv.includes('--yes')) {
    console.error(
      'Lệnh này xoá mọi khóa học, bài giảng, thông báo và tài khoản (trừ quản trị viên chính) trên kho dữ liệu đang cấu hình.\n' +
        'Chạy lại với --yes nếu bạn chắc chắn.',
    );
    process.exit(1);
  }
  const { restoreDatabaseFromR2IfNeeded, flushDatabaseCloudSyncNow } = await import('../lib/db-cloud-sync');
  const { db } = await import('../lib/store');
  const { purgeAllCoursesAndLessons } = await import('../lib/lms-store');

  await restoreDatabaseFromR2IfNeeded();
  purgeAllCoursesAndLessons();

  const d = db();
  d.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      provider TEXT NOT NULL,
      mssv TEXT,
      password_hash TEXT,
      salt TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      href TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'course_ready',
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  const keepEmail = 'minhtn.edu@gmail.com';
  const deletedUsers = d
    .prepare('DELETE FROM users WHERE LOWER(email) != LOWER(?)')
    .run(keepEmail);
  d.prepare('DELETE FROM notifications').run();

  const existing = d
    .prepare('SELECT id, email, name, role FROM users WHERE LOWER(email) = LOWER(?)')
    .get(keepEmail) as { id: string; email: string; name: string; role: string } | undefined;

  if (!existing) {
    d.prepare(
      'INSERT INTO users (id, email, name, role, provider, mssv, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'admin-minh-soditec',
      keepEmail,
      'Trịnh Nhật Minh',
      'admin',
      'gmail',
      null,
      null,
      null,
      new Date().toISOString(),
    );
  } else if (existing.role !== 'admin') {
    d.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existing.id);
  }

  const remainingUsers = d.prepare('SELECT id, email, name, role FROM users').all();
  const remainingCourses = d.prepare('SELECT COUNT(*) AS c FROM lms_courses').get() as { c: number };
  const remainingLessons = d.prepare('SELECT COUNT(*) AS c FROM lessons').get() as { c: number };

  // Throws when the cloud copy was not updated, so the script never reports a purge that did not happen.
  await flushDatabaseCloudSyncNow(true);

  console.log(
    JSON.stringify(
      {
        ok: true,
        deletedUsers: deletedUsers.changes,
        remainingUsers,
        remainingCourses: remainingCourses.c,
        remainingLessons: remainingLessons.c,
        r2Synced: true,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
