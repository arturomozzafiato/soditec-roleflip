import { after } from 'next/server';
import { requireTeacher } from '@/lib/auth';
import { approveCoursePlanJob, approveCourseScriptsJob, waitForCourseJob } from '@/lib/course-generator';
import { body, route } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ jobId: string }> };

export function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { jobId } = await params;
    const data = (await body(req).catch(() => ({}))) as Record<string, unknown>;
    const stage = String(data.stage || 'plan');

    if (stage === 'scripts') {
      const job = approveCourseScriptsJob(jobId, {
        draftScripts: data.draftScripts,
        voiceCode: typeof data.voiceCode === 'string' ? data.voiceCode : undefined,
      });
      try {
        after(async () => {
          await waitForCourseJob(job.id).catch(() => {});
        });
      } catch {
        // Ignore outside request context
      }
      return { job };
    }

    const job = approveCoursePlanJob(jobId, {
      plan: data.plan,
      voiceCode: typeof data.voiceCode === 'string' ? data.voiceCode : undefined,
    });
    try {
      after(async () => {
        await waitForCourseJob(job.id).catch(() => {});
      });
    } catch {
      // Ignore outside request context
    }
    return { job };
  });
}
