import { setTimeout as delay } from 'node:timers/promises';
import { after } from 'next/server';
import { requireTeacher } from '@/lib/auth';
import {
  approveCoursePlanJob,
  approveCourseScriptsJob,
  getCourseJob,
  triggerSelfChainedCourseWorker,
  waitForCourseJob,
} from '@/lib/course-generator';
import { courseTasksEnabled, enqueueCourseTask } from '@/lib/course-tasks';
import { body, route } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ jobId: string }> };

function scheduleBackgroundChain(jobId: string, baseUrl: string) {
  try {
    after(async () => {
      await Promise.race([waitForCourseJob(jobId), delay(35_000)]).catch(() => {});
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
    // Ignore outside request context
  }
}

export function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { jobId } = await params;
    const baseUrl = process.env.PUBLIC_ORIGIN?.trim() || new URL(req.url).origin;
    const data = (await body(req).catch(() => ({}))) as Record<string, unknown>;
    const stage = String(data.stage || 'plan');

    if (stage === 'scripts') {
      const job = approveCourseScriptsJob(jobId, {
        draftScripts: data.draftScripts,
      });
      if (courseTasksEnabled()) await enqueueCourseTask(job.id);
      else scheduleBackgroundChain(job.id, baseUrl);
      return { job };
    }

    const job = approveCoursePlanJob(jobId, {
      plan: data.plan,
    });
    if (courseTasksEnabled()) await enqueueCourseTask(job.id);
    else scheduleBackgroundChain(job.id, baseUrl);
    return { job };
  });
}
