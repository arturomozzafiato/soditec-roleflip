import Link from 'next/link';
import { isTeacher } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import {
  computeStudentProgress,
  getLMSCourse,
  listCourseEnrollments,
  listExamAttempts,
  listLMSCourses,
  listSubmissions,
} from '@/lib/lms-store';
import Login from '@/components/Login';
import TeacherNav from '@/components/lms/TeacherNav';
import InstructorClient from '@/components/lms/InstructorClient';

export const dynamic = 'force-dynamic';

export default async function TeacherInstructorPage({
  searchParams,
}: {
  searchParams: Promise<{ courseId?: string }>;
}) {
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  const params = await searchParams;
  const allCourses = listLMSCourses();
  if (allCourses.length === 0) {
    return (
      <main className="shell studio-page">
        <TeacherNav />
        <div className="page-intro">
          <div>
            <h1>Quản lý lớp &amp; thi</h1>
          </div>
        </div>
        <section className="panel" style={{ padding: '40px 24px', textAlign: 'center', display: 'grid', gap: 12, justifyItems: 'center' }}>
          <strong style={{ fontSize: '1.05rem', color: '#0f172a' }}>Chưa có học phần nào</strong>
          <Link href="/teacher/ai-course" className="btn primary">
            Tạo khoá học mới
          </Link>
        </section>
      </main>
    );
  }
  const courseId =
    params.courseId && allCourses.some((c) => c.id === params.courseId)
      ? params.courseId
      : allCourses[0].id;
  const course = getLMSCourse(courseId);
  const enrollments = listCourseEnrollments(courseId);
  const studentSummaries = enrollments.map((e) => ({
    enrollment: e,
    progress: computeStudentProgress(course, e.studentId),
  }));
  const attempts = listExamAttempts(courseId);
  const submissions = listSubmissions(courseId);

  const featuredCourseNumbers = new Set(['Latex01', 'Dsa01', 'STAT101', 'MI1141']);
  const quickCourses = allCourses.filter(
    (c) => featuredCourseNumbers.has(c.number) || c.id === course.id,
  );

  return (
    <main className="shell studio-page">
      <TeacherNav courseId={course.id} />
      <div className="page-intro" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <h1>Quản lý Lớp, Điểm &amp; Coi thi</h1>
          <p>
            <strong>{course.title}</strong> ({course.number}) · Ghi danh MSSV, phổ điểm, chấm lại bài tập, bù giờ thi, tự luận ORA &amp; cấp chứng chỉ.
          </p>
        </div>
        <div className="actions" style={{ flexWrap: 'wrap' }}>
          {quickCourses.map((c) => (
            <Link
              key={c.id}
              href={'/teacher/instructor?courseId=' + encodeURIComponent(c.id)}
              className={'btn small' + (c.id === course.id ? ' primary' : '')}
            >
              {c.number}
            </Link>
          ))}
        </div>
      </div>
      <InstructorClient
        key={course.id}
        course={course}
        allCourses={allCourses.map((c) => ({
          id: c.id,
          number: c.number,
          title: c.title,
          run: c.run,
        }))}
        initialStudents={studentSummaries}
        initialAttempts={attempts}
        initialSubmissions={submissions}
      />
    </main>
  );
}
