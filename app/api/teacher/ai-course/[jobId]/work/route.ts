import { setTimeout as delay } from 'node:timers/promises';
import { after } from 'next/server';
import { requireTeacher } from '@/lib/auth';
import {
  ensureCourseJobRunning,
  getCourseJob,
  repairCourseJobAudio,
  resumeCourseJob,
  waitForCourseJob,
} from '@/lib/course-generator';
import { body, route } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Ctx = { params: Promise<{ jobId: string }> };

/**
 * Long-lived Cloud Run worker slice:
 * Keeps an active HTTP request open for up to 40s per slice so Google Cloud Run allocates 100% unthrottled CPU
 * to Gemini + VBee synthesis, AND registers Next.js `after()` so background execution continues if the tab closes.
 */
export function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { jobId } = await params;
    const payload = (await body(req).catch(() => ({}))) as Record<string, unknown>;
    const action = String(payload.action || 'work');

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
          await waitForCourseJob(jobId).catch(() => {});
        });
      } catch {
        // Ignore outside Next.js request context
      }

      await Promise.race([waitForCourseJob(jobId), delay(40_000)]);
    }

    return { job: getCourseJob(jobId) };
  });
}
