import { isAdmin, isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { listLibraries, listLMSCourses } from '@/lib/lms-store';
import { readLessons } from '@/lib/store';
import Login from '@/components/Login';
import TeacherNav from '@/components/lms/TeacherNav';
import StudioClient from '@/components/lms/StudioClient';

export const metadata = { title: 'Soạn khoá học' };
export const dynamic = 'force-dynamic';

export default async function TeacherStudioPage({
  searchParams,
}: {
  searchParams?: Promise<{ courseId?: string }>;
}) {
  await requireAuthenticatedPage('/teacher/studio');
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  const courses = listLMSCourses();
  const params = searchParams ? await searchParams : {};
  const initialCourseId =
    params.courseId && courses.some((c) => c.id === params.courseId)
      ? params.courseId
      : courses[0]?.id || '';

  return (
    <main className="shell studio-page">
      <TeacherNav courseId={initialCourseId} />
      <div className="page-intro">
        <div style={{ minWidth: 0 }}>
          <h1>Soạn khoá học</h1>
        </div>
      </div>
      <StudioClient
        initialCourses={courses}
        initialCourseId={initialCourseId}
        canDeleteCourses={await isAdmin()}
        lessons={readLessons().map(({ id, title, published }) => ({ id, title, published }))}
        bankQuestions={listLibraries().flatMap((library) =>
          library.questions.flatMap((q) => (q.problem ? [{ id: q.id, title: q.title, library: library.name, problem: q.problem }] : [])),
        )}
      />
    </main>
  );
}
