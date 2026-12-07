import { requireAdmin } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { dsaLessons } from '@/lib/dsa-demo';
import { route } from '@/lib/http';
import { forceSaveLessonAudioRepair, listLessons } from '@/lib/store';
import { buildInteractiveWhiteboardLesson } from '@/lib/whiteboard-video';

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
    for (const lesson of allWhiteboard) {
      if (!lesson.whiteboard) continue;
      const built = await buildInteractiveWhiteboardLesson(lesson.whiteboard);
      const checkpoints = lesson.checkpoints.map((cp, idx) => {
        const boardIdx = Math.min(built.boardEnds.length - 1, Math.max(0, idx + 1));
        const at = Number(Math.min(built.duration, built.boardEnds[boardIdx] ?? built.duration).toFixed(2));
        const reviewStart = Number((boardIdx > 0 ? built.boardEnds[boardIdx - 1] : 0).toFixed(2));
        return { ...cp, at, reviewStart };
      });
      forceSaveLessonAudioRepair({
        ...lesson,
        video: built.video,
        duration: built.duration,
        segments: built.segments,
        slides: built.slides,
        stepTimings: built.stepTimings,
        boardEnds: built.boardEnds,
        checkpoints,
      });
      updatedIds.push(lesson.id);
    }

    await flushDatabaseCloudSyncNow();
    return {
      ok: true,
      revoicedCount: updatedIds.length,
      updatedIds,
    };
  });
}
