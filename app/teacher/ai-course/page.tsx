import { Suspense } from 'react';
import { isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { listCourseJobs } from '@/lib/course-generator';
import { isolatedDemo } from '@/lib/demo-access';
import Login from '@/components/Login';
import TeacherNav from '@/components/lms/TeacherNav';
import AiCourseStudioClient from '@/components/lms/AiCourseStudioClient';

export const metadata = { title: 'Tạo khoá học từ PDF' };
export const dynamic = 'force-dynamic';

export default async function TeacherAiCoursePage() {
  await requireAuthenticatedPage('/teacher/ai-course');
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  const jobs = listCourseJobs(25);

  return (
    <main className="shell studio-page">
      <TeacherNav />
      <div className="page-intro">
        <div>
          <h1>Tạo khoá học từ PDF</h1>
        </div>
      </div>
      <Suspense fallback={null}>
        <AiCourseStudioClient initialJobs={jobs} />
      </Suspense>
    </main>
  );
}
