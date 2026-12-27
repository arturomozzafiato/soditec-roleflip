import LearnRoomClient from '@/components/learner/LearnRoomClient';
import { isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { getLesson } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  try {
    await restoreDatabaseFromR2IfNeeded();
    const lesson = getLesson(decodeURIComponent((await params).id));
    // A draft's name stays with the lecturers.
    return { title: lesson.published || (await isTeacher()) ? lesson.title : 'Bài học' };
  } catch {
    return { title: 'Bài học' };
  }
}

export default async function LearnPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') qs.set(k, v);
    else if (Array.isArray(v)) {
      for (const item of v) qs.append(k, item);
    }
  }
  const query = qs.toString();
  await requireAuthenticatedPage('/learn/' + encodeURIComponent(id) + (query ? '?' + query : ''));
  return <LearnRoomClient />;
}
