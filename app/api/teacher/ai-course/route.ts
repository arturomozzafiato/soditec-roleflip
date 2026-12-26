import { setTimeout as delay } from 'node:timers/promises';
import { after } from 'next/server';
import { currentUser, requireTeacher } from '@/lib/auth';
import {
  getCourseJob,
  listCourseJobs,
  startSyllabusCourseJob,
  triggerSelfChainedCourseWorker,
  waitForCourseJob,
} from '@/lib/course-generator';
import { isLessonCountRange, MAX_COURSE_LESSONS, type LessonCountRange } from '@/lib/course-lesson-count';
import { courseTasksEnabled, enqueueCourseTask } from '@/lib/course-tasks';
import { route } from '@/lib/http';
import { boundedForm, IngestError } from '@/lib/ingest';
import { AppError } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return route(async () => {
    await requireTeacher();
    return { jobs: listCourseJobs(25) };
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

    const autonomous = String(form.get('autonomous') || '') === '1';
    const autoPublish = autonomous && String(form.get('autoPublish') ?? '1') === '1';
    const rawCount = String(form.get('lessonCount') || 'auto').trim();
    const rawMin = form.get('minLessons');
    const rawMax = form.get('maxLessons');
    let lessonCountRange: LessonCountRange | undefined;
    if (!autonomous && (rawCount === 'range' || rawMin !== null || rawMax !== null)) {
      const min = Number(rawMin);
      const max = Number(rawMax);
      if (!isLessonCountRange(min, max)) {
        throw new AppError(`Nhập khoảng số bài hợp lệ từ 1 đến ${MAX_COURSE_LESSONS}.`, 400);
      }
      lessonCountRange = { min, max };
    }
    const parsedCount = !autonomous && !lessonCountRange && rawCount && rawCount !== 'auto'
      && Number.isFinite(Number(rawCount))
      ? Math.max(1, Math.min(MAX_COURSE_LESSONS, Math.trunc(Number(rawCount))))
      : null;

    const job = await startSyllabusCourseJob({
      file: rawFile,
      ownerId: user?.id || 'teacher:broadcast',
      targetLessonCount: parsedCount,
      lessonCountRange,
      customTitle: String(form.get('title') || '').trim() || undefined,
      courseCode: String(form.get('courseCode') || '').trim() || undefined,
      extraNotes: String(form.get('extraNotes') || '').trim() || undefined,
      autonomous,
      autoPublish,
    });

    if (courseTasksEnabled()) {
      await enqueueCourseTask(job.id);
      return { job, queuedInCloud: true };
    }

    const baseUrl = process.env.PUBLIC_ORIGIN?.trim() || new URL(req.url).origin;
    try {
      after(async () => {
        await Promise.race([waitForCourseJob(job.id), delay(35_000)]).catch(() => {});
        try {
          const latest = getCourseJob(job.id);
          if (
            latest.status === 'planning' ||
            latest.status === 'scripting' ||
            latest.status === 'voicing'
          ) {
            triggerSelfChainedCourseWorker(job.id, baseUrl);
          }
        } catch {
          // ignore
        }
      });
    } catch {
      // Fallback when called outside Next.js request context (e.g. unit tests)
    }

    return { job };
  });
}
