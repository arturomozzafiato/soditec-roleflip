import { isolatedDemo } from '@/lib/demo-access';
import { currentUser, isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { getLesson, listFinished, savedOverview } from '@/lib/store';
import { sampleCohortFor } from '@/lib/reports';
import { demo } from '@/lib/demo';
import { latexDemo } from '@/lib/latex-demo';
import Reports from '@/components/Reports';
import Login from '@/components/Login';
import { notFound } from 'next/navigation';

export const metadata = { title: 'Báo cáo bài học' };
export const dynamic = 'force-dynamic';

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sample?: string; session?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  await requireAuthenticatedPage('/teacher/reports/' + encodeURIComponent(id));
  if (!(await isTeacher())) {
    const user = await currentUser();
    return <Login demoEnabled={isolatedDemo()} loggedInStudent={user?.role === 'student' ? user : null} />;
  }
  let lesson;
  try {
    lesson = getLesson(id);
  } catch {
    notFound();
  }
  const isDemoLesson = lesson.id === demo.id || lesson.id === latexDemo.id;
  const sampleInitially = isDemoLesson && sp.sample === '1';
  const initialSessions = sampleInitially ? sampleCohortFor(lesson.id) : listFinished(lesson.id);
  const initialOverview = savedOverview(lesson.id, sampleInitially);

  return (
    <Reports
      lesson={lesson}
      initial={initialSessions}
      initialOverview={initialOverview}
      focusSessionId={sp.session || undefined}
      sampleInitially={sampleInitially}
      demo={isDemoLesson}
    />
  );
}
