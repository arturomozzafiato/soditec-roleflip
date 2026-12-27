import { isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { listLibraries } from '@/lib/lms-store';
import Login from '@/components/Login';
import TeacherNav from '@/components/lms/TeacherNav';
import LibrariesClient from '@/components/lms/LibrariesClient';

export const metadata = { title: 'Ngân hàng câu hỏi' };
export const dynamic = 'force-dynamic';

export default async function TeacherLibrariesPage() {
  await requireAuthenticatedPage('/teacher/libraries');
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  const libraries = listLibraries();

  return (
    <main className="shell studio-page">
      <TeacherNav studentViewHref="/courses" />
      <div className="page-intro">
        <div style={{ minWidth: 0 }}>
          <h1>Ngân hàng câu hỏi</h1>
        </div>
      </div>
      <LibrariesClient initial={libraries} />
    </main>
  );
}
