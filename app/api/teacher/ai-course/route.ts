import { after } from 'next/server';
import { currentUser, requireTeacher } from '@/lib/auth';
import { listCourseJobs, startSyllabusCourseJob, waitForCourseJob } from '@/lib/course-generator';
import { feinVoices } from '@/lib/fein-voices';
import { route } from '@/lib/http';
import { boundedForm, IngestError } from '@/lib/ingest';
import { AppError } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireTeacher();
    return {
      jobs: listCourseJobs(25),
      voices: feinVoices,
    };
  });
}

export function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const user = await currentUser();
    let form: FormData;
    try {
      form = await boundedForm(req, 22 * 1024 * 1024);
    } catch (e) {
      if (e instanceof IngestError) throw new AppError(e.message, e.status);
      throw e;
    }

    const rawFile = form.get('syllabus');
    if (!(rawFile instanceof File) || !rawFile.size) {
      throw new AppError('Vui lòng chọn tệp đề cương PDF (Syllabus).', 400);
    }

    const rawCount = String(form.get('lessonCount') || '').trim();
    const parsedCount =
      rawCount && rawCount !== 'auto' && Number.isFinite(Number(rawCount))
        ? Math.max(1, Math.min(30, Math.trunc(Number(rawCount))))
        : null;

    const autonomous = String(form.get('autonomous') || '') === '1';
    const autoPublish = String(form.get('autoPublish') || '') === '1';

    const job = await startSyllabusCourseJob({
      file: rawFile,
      ownerId: user?.id || 'teacher:broadcast',
      targetLessonCount: parsedCount,
      customTitle: String(form.get('title') || '').trim() || undefined,
      courseCode: String(form.get('courseCode') || '').trim() || undefined,
      voiceCode: String(form.get('voiceCode') || '').trim() || undefined,
      extraNotes: String(form.get('extraNotes') || '').trim() || undefined,
      autonomous,
      autoPublish,
    });

    try {
      after(async () => {
        await waitForCourseJob(job.id).catch(() => {});
      });
    } catch {
      // Fallback when called outside Next.js request context (e.g. unit tests)
    }

    return { job };
  });
}
