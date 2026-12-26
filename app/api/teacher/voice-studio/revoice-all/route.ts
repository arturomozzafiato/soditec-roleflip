import { requireAdmin } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { dsaLessons } from '@/lib/dsa-demo';
import { DEFAULT_FEIN_VOICE_ID } from '@/lib/fein-voice-profiles';
import { feinGpuConcurrency } from '@/lib/fein-gpu-tts';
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
    const batchSize = Math.min(10, Math.max(1, feinGpuConcurrency()));
    for (let start = 0; start < allWhiteboard.length; start += batchSize) {
      const batch = allWhiteboard.slice(start, start + batchSize);
      const results = await Promise.all(
        batch.map(async (lesson) => {
          if (!lesson.whiteboard) return null;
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
            voiceCode: DEFAULT_FEIN_VOICE_ID,
            feinVoiceVersion: built.feinVoiceVersion,
          });
          return lesson.id;
        }),
      );
      for (const id of results) {
        if (id) updatedIds.push(id);
      }
    }

    await flushDatabaseCloudSyncNow();
    return {
      ok: true,
      revoicedCount: updatedIds.length,
      updatedIds,
    };
  });
}
