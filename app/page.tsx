import Link from 'next/link';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { currentUser, isTeacher, lmsStudentIdentity } from '@/lib/auth';
import { listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';
import CatalogClient from '@/components/lms/CatalogClient';
import OpenFeinHeroButton from '@/components/OpenFeinHeroButton';
import { GlassButton } from '@/components/liquid-glass/glass-button';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const [studentId, user, teacher] = await Promise.all([
    lmsStudentIdentity(),
    currentUser(),
    isTeacher(),
  ]);
  const courses = listPublishedLMSCourses();
  const signedIn = Boolean(user) || teacher;
  // Guests may still carry an old `guest:…` enrollment that they can never open.
  const enrolledIds = signedIn && studentId ? listStudentEnrollments(studentId).map((e) => e.courseId) : [];

  return (
    <main className="sd-container">
      <section
        className="sd-home-hero-grid"
        aria-label="RoleFlip"
        style={{ alignItems: 'center', marginBottom: 40 }}
      >
        <div className="sd-apple-hero" style={{ marginBottom: 0 }}>
          <span
            className="sd-chip indigo"
            style={{
              marginBottom: 14,
              background: 'rgba(11, 59, 102, 0.07)',
              color: '#0b3b66',
              fontWeight: 600,
            }}
          >
            RoleFlip
          </span>
          <h1>
            {user ? (
              `Chào ${user.name.split(' ').slice(-2).join(' ')}.`
            ) : (
              'Học bằng cách dạy lại.'
            )}
          </h1>
          <p style={{ maxWidth: '48ch' }}>
            Xem bảng trắng, thử trả lời một câu hỏi tại điểm dừng và quay lại phần kiến thức cần ôn.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <GlassButton asChild size="lg" material="tinted" icon={<ArrowRight />} className="bg-[#0b3b66] text-white">
              <Link href="/demo">Thử bài học mẫu</Link>
            </GlassButton>
            {courses.length > 0 && (
              <GlassButton asChild size="lg" material="clear" icon={<ArrowDown />}>
                <a href="#open-courses">Khoá học</a>
              </GlassButton>
            )}
          </div>
        </div>

        <OpenFeinHeroButton variant="stage" />
      </section>

      <section id="open-courses" aria-label="Khoá học">
        <div className="sd-section-header">
          <h2>Khoá học</h2>
          {courses.length > 0 && (
            <Link href="/courses" className="sd-section-link">
              Xem tất cả →
            </Link>
          )}
        </div>
        <CatalogClient
          courses={courses}
          enrolledIds={enrolledIds}
          studentId={studentId}
          isTeacher={teacher}
          signedIn={signedIn}
        />
      </section>
    </main>
  );
}
