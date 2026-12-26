import { createHmac, timingSafeEqual } from 'node:crypto';
import { flushDatabaseCloudSyncNow } from './db-cloud-sync';
import { googleCloudAccessToken } from './google-cloud-access';
import { AppError } from './store';

export function courseTasksEnabled(): boolean {
  return Boolean(process.env.COURSE_TASKS_QUEUE?.trim());
}

function taskToken(jobId: string): string {
  const key = process.env.ROLEFLIP_COOKIE_SECRET?.trim();
  if (!key) throw new AppError('Thiếu cấu hình xác thực Cloud Tasks.', 503);
  return createHmac('sha256', key).update(`roleflip:cloud-course-task:${jobId}`).digest('base64url');
}

export function verifyCourseTask(jobId: string, token: string | null): boolean {
  if (!token || !courseTasksEnabled()) return false;
  const expected = Buffer.from(taskToken(jobId));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function enqueueCourseTask(jobId: string): Promise<void> {
  const queue = process.env.COURSE_TASKS_QUEUE?.trim();
  const origin = process.env.PUBLIC_ORIGIN?.trim();
  if (!queue || !/^projects\/[\w-]+\/locations\/[\w-]+\/queues\/[\w-]+$/.test(queue) || !origin?.startsWith('https://')) {
    throw new AppError('Cấu hình Cloud Tasks cho khóa học chưa đầy đủ.', 503);
  }
  try {
    await flushDatabaseCloudSyncNow(true);
    const accessToken = await googleCloudAccessToken();

    const res = await fetch(`https://cloudtasks.googleapis.com/v2/${queue}/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: {
          httpRequest: {
            httpMethod: 'POST',
            url: new URL(`/api/teacher/ai-course/${encodeURIComponent(jobId)}/work`, origin).href,
            headers: { 'Content-Type': 'application/json', 'x-rf-course-task': taskToken(jobId) },
            body: Buffer.from(JSON.stringify({ action: 'work' })).toString('base64'),
          },
          dispatchDeadline: '300s',
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) throw new Error(`Cloud Tasks HTTP ${res.status}`);
  } catch (err) {
    console.warn('[course-tasks] Enqueue failed:', err instanceof Error ? err.message : err);
    throw new AppError('Chưa thể bàn giao khóa học cho hàng đợi cloud. Hãy mở tiến trình đã tạo và nhấn Tiếp tục.', 503);
  }
}
