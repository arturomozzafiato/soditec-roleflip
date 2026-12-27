import { requireAdmin } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { dsaLessons } from '@/lib/dsa-demo';
import { revoiceLesson } from '@/lib/course-generator';
import { feinGpuConcurrency } from '@/lib/fein-gpu-tts';
import { route } from '@/lib/http';
import { listLessons } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export function POST(req: Request) {
  return route(async () => {
    await requireAdmin();
    const url = new URL(req.url);
    const targetLessonId = url.searchParams.get('lessonId')?.trim() || '';
    const seededIds = new Set(dsaLessons.map((l) => l.id));
    const allWhiteboard = listLessons().filter(
      (l) =>
        l.video.kind === 'whiteboard' &&
        l.whiteboard?.boards?.length &&
        !seededIds.has(l.id) &&
        (!targetLessonId || l.id === targetLessonId),
    );

    const updatedIds: string[] = [];
    const failed: { id: string; title: string; error: string }[] = [];
    const batchSize = Math.min(10, Math.max(1, feinGpuConcurrency()));
    for (let start = 0; start < allWhiteboard.length; start += batchSize) {
      const batch = allWhiteboard.slice(start, start + batchSize);
      const results = await Promise.allSettled(batch.map((lesson) => revoiceLesson(lesson.id)));
      results.forEach((result, i) => {
        const { id, title } = batch[i];
        if (result.status === 'fulfilled') updatedIds.push(id);
        else failed.push({ id, title, error: result.reason instanceof Error ? result.reason.message : 'Lỗi không xác định' });
      });
    }

    await flushDatabaseCloudSyncNow();
    return {
      ok: failed.length === 0,
      revoicedCount: updatedIds.length,
      updatedIds,
      failed,
    };
  });
}
