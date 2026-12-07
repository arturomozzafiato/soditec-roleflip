import { after } from 'next/server';
import { requireTeacher } from '@/lib/auth';
import {
  ensureCourseJobRunning,
  getJobDraftScripts,
  publishGeneratedCourseJob,
  waitForCourseJob,
} from '@/lib/course-generator';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { route } from '@/lib/http';
import { getLesson } from '@/lib/store';
import { computeTranscriptSignature } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ jobId: string }> };

export function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { jobId } = await params;
    const job = ensureCourseJobRunning(jobId);
    if (job.status === 'planning' || job.status === 'scripting' || job.status === 'voicing') {
      try {
        after(async () => {
          await waitForCourseJob(jobId).catch(() => {});
        });
      } catch {
        // Ignore outside request context
      }
    }
    const draftScripts =
      job.status === 'script_review' || job.status === 'voicing'
        ? getJobDraftScripts(jobId)
        : [];

    const lessons = job.lessons
      .map((ref) => {
        try {
          const l = getLesson(ref.lessonId);
          const transcriptDirty = Boolean(
            l.transcriptRenderedSignature &&
              computeTranscriptSignature(l.segments) !== l.transcriptRenderedSignature,
          );
          return {
            ...l,
            transcriptDirty,
          };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return { job, draftScripts, lessons };
  });
}

export function POST(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { jobId } = await params;
    const result = publishGeneratedCourseJob(jobId);
    await flushDatabaseCloudSyncNow().catch(() => {});
    return {
      ok: true,
      courseId: result.course.id,
      publishedCount: result.publishedLessons.length,
    };
  });
}
