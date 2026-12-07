import Link from 'next/link';
import { Layers, Plus } from 'lucide-react';
import { isTeacher, lmsStudentIdentity } from '@/lib/auth';
import { listLMSCourses, listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';
import CatalogClient from '@/components/lms/CatalogClient';

export const dynamic = 'force-dynamic';

export default async function CoursesCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ enrolled?: string }>;
}) {
  const [{ enrolled }, studentId, teacher] = await Promise.all([
    searchParams,
    lmsStudentIdentity(),
    isTeacher(),
  ]);
  const courses = teacher ? listLMSCourses() : listPublishedLMSCourses();
  const enrolledIds = studentId ? listStudentEnrollments(studentId).map((e) => e.courseId) : [];
  const onlyEnrolled = enrolled === '1';

  return (
    <main className="sd-container">
      <section className="sd-section-header" style={{ marginBottom: 24, alignItems: 'flex-end' }}>
        <div>
          <h1
            style={{
              fontSize: 'clamp(1.85rem, 3.2vw, 2.4rem)',
              fontWeight: 700,
              letterSpacing: '-0.03em',
              color: 'var(--apple-ink)',
            }}
          >
            Khoá học
          </h1>
        </div>
        {teacher && (
          <div className="actions">
            <Link href="/teacher/ai-course" className="sd-btn-primary">
              <Plus size={15} /> Tạo khoá học mới
            </Link>
            <Link href="/teacher/studio" className="sd-btn-outline">
              <Layers size={15} /> Studio
            </Link>
          </div>
        )}
      </section>

      <CatalogClient
        courses={courses}
        enrolledIds={enrolledIds}
        studentId={studentId}
        initialEnrolledOnly={onlyEnrolled}
        isTeacher={teacher}
      />
    </main>
  );
}
