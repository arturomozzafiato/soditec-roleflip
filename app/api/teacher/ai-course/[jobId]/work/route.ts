import { setTimeout as delay } from 'node:timers/promises';
import { after } from 'next/server';
import { requireTeacher } from '@/lib/auth';
import {
  ensureCourseJobRunning,
  getCourseJob,
  repairCourseJobAudio,
  retryCourseCover,
  resumeCourseJob,
  triggerSelfChainedCourseWorker,
  verifyCourseWorkerToken,
  waitForCourseJob,
} from '@/lib/course-generator';
import { body, route } from '@/lib/http';
import { courseTasksEnabled, enqueueCourseTask, verifyCourseTask } from '@/lib/course-tasks';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { holdGpuForCourseQueue } from '@/lib/fein-gpu-tts';
import { AppError } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ jobId: string }> };

function findJob(jobId: string) {
  try {
    return getCourseJob(jobId);
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return null;
    throw error;
  }
}

/**
 * Long-lived Cloud Run worker slice:
 * Keeps an active HTTP request open for up to 40s per slice so Google Cloud Run allocates 100% unthrottled CPU
 * to Gemini and GPU synthesis. Managed deployments keep the Cloud Task until the job reaches a review or terminal state.
 */
export function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { jobId } = await params;
    const managed = courseTasksEnabled();
    const dispatched = verifyCourseTask(jobId, req.headers.get('x-rf-course-task'));
    const workerToken = req.headers.get('x-rf-worker-token');
    if (!dispatched && (managed || !verifyCourseWorkerToken(jobId, workerToken))) {
      await requireTeacher();
    }

    const baseUrl = process.env.PUBLIC_ORIGIN?.trim() || new URL(req.url).origin;
    const payload = (await body(req).catch(() => ({}))) as Record<string, unknown>;
    const action = String(payload.action || 'work');
    if (!dispatched && action === 'generate_cover') return { job: await retryCourseCover(jobId) };

    if (managed) {
      const isRunning = (status: string) => status === 'planning' || status === 'scripting' || status === 'voicing';
      if (!dispatched) {
        const job = action === 'repair_audio' ? repairCourseJobAudio(jobId, false)
          : action === 'resume' ? resumeCourseJob(jobId, false)
            : getCourseJob(jobId);
        if (action !== 'work' && isRunning(job.status)) await enqueueCourseTask(jobId);
        return { job };
      }
      const currentJob = findJob(jobId);
      // A deleted job is done. An error would make the task queue send it again and again.
      if (!currentJob) return { gone: true };
      // Only hold GPU warm during planning/scripting; once voicing is active, real TTS traffic keeps GPUs warm without stealing concurrency slots.
      if (currentJob.status === 'planning' || currentJob.status === 'scripting') {
        holdGpuForCourseQueue();
      }
      ensureCourseJobRunning(jobId);
      await Promise.race([waitForCourseJob(jobId), delay(240_000, undefined, { ref: false })]);
      const job = findJob(jobId);
      await flushDatabaseCloudSyncNow(true);
      if (!job) return { gone: true };
      if (isRunning(job.status)) throw new AppError('Khóa học vẫn đang được xử lý.', 409);
      return { job };
    }

    const initial =
      action === 'repair_audio'
        ? repairCourseJobAudio(jobId)
        : action === 'resume'
          ? resumeCourseJob(jobId)
          : ensureCourseJobRunning(jobId);

    if (
      initial.status === 'planning' ||
      initial.status === 'scripting' ||
      initial.status === 'voicing'
    ) {
      try {
        after(async () => {
          await Promise.race([waitForCourseJob(jobId), delay(40_000)]).catch(() => {});
          try {
            const latest = getCourseJob(jobId);
            if (
              latest.status === 'planning' ||
              latest.status === 'scripting' ||
              latest.status === 'voicing'
            ) {
              triggerSelfChainedCourseWorker(jobId, baseUrl);
            }
          } catch {
            // ignore
          }
        });
      } catch {
        // Ignore outside Next.js request context
      }

      await Promise.race([waitForCourseJob(jobId), delay(40_000)]);
    }

    return { job: getCourseJob(jobId) };
  });
}
