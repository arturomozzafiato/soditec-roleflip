import Link from 'next/link';
import { Layers, Plus } from 'lucide-react';
import { isTeacher, lmsStudentIdentity, requireAuthenticatedPage } from '@/lib/auth';
import { courseCard } from '@/lib/lms-course';
import { listLMSCourses, listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';
import CatalogClient from '@/components/lms/CatalogClient';
import { GlassButton } from '@/components/liquid-glass/glass-button';

export const metadata = { title: 'Khoá học' };
export const dynamic = 'force-dynamic';

export default async function CoursesCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ enrolled?: string }>;
}) {
  const { enrolled } = await searchParams;
  await requireAuthenticatedPage(enrolled === '1' ? '/courses?enrolled=1' : '/courses');
  const [studentId, teacher] = await Promise.all([
    lmsStudentIdentity(),
    isTeacher(),
  ]);
  const courses = (teacher ? listLMSCourses() : listPublishedLMSCourses()).map(courseCard);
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
          <div className="actions gap-2">
            {courses.length > 0 && (
              <GlassButton
                asChild
                size="md"
                material="tinted"
                icon={<Plus />}
                iconPosition="start"
                className="bg-[#0b3b66] text-white"
              >
                <Link href="/teacher/ai-course">Tạo khoá học mới</Link>
              </GlassButton>
            )}
            <GlassButton
              asChild
              size="md"
              material="clear"
              icon={<Layers />}
              iconPosition="start"
              className="text-[#0b3b66]"
            >
              <Link href="/teacher/studio">Soạn khoá học</Link>
            </GlassButton>
          </div>
        )}
      </section>

      <CatalogClient
        key={onlyEnrolled ? 'enrolled' : 'all'}
        courses={courses}
        enrolledIds={enrolledIds}
        initialEnrolledOnly={onlyEnrolled}
        isTeacher={teacher}
        signedIn
      />
    </main>
  );
}
