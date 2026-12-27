import Link from 'next/link';
import { ArrowDown, ArrowRight, Plus } from 'lucide-react';
import { currentUser, isTeacher, lmsStudentIdentity } from '@/lib/auth';
import { courseCard } from '@/lib/lms-course';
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
  const courses = listPublishedLMSCourses().map(courseCard);
  const signedIn = Boolean(user) || teacher;
  // Guests may still carry an old `guest:…` enrollment that they can never open.
  const enrollments = signedIn && studentId ? listStudentEnrollments(studentId) : [];
  const enrolledIds = enrollments.map((e) => e.courseId);
  const latest = [...enrollments].sort((a, b) => b.enrolledAt.localeCompare(a.enrolledAt));
  const current = latest.map((e) => courses.find((c) => c.id === e.courseId)).find(Boolean);

  return (
    <main className="sd-container">
      <section
        className="sd-home-hero-grid"
        aria-label="RoleFlip"
        style={{ alignItems: 'center', marginBottom: 40 }}
      >
        <div className="sd-apple-hero" style={{ marginBottom: 0 }}>
          <h1>{user ? `Chào ${user.name.split(' ').slice(-2).join(' ')}.` : 'Học bằng cách dạy lại.'}</h1>
          <p style={{ maxWidth: '48ch' }}>
            {teacher ? (
              'Soạn bài giảng, xem báo cáo của lớp và chấm câu trả lời của sinh viên.'
            ) : current ? (
              <>
                Bạn đang học <strong>{current.title}</strong>.
              </>
            ) : (
              'Xem một bài giảng ngắn rồi giảng lại cho Fein. Fein hỏi thêm, chỉ ra chỗ bạn chưa chắc và mở đúng đoạn cần xem lại.'
            )}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <GlassButton asChild size="lg" material="tinted" icon={<ArrowRight />} className="bg-[#0b3b66] text-white">
              {teacher ? (
                <Link href="/teacher">Vào phòng giảng viên</Link>
              ) : current ? (
                <Link href={'/courses/' + encodeURIComponent(current.id)}>Học tiếp</Link>
              ) : (
                <Link href="/demo">Thử bài học mẫu</Link>
              )}
            </GlassButton>
            {teacher ? (
              <GlassButton asChild size="lg" material="clear" icon={<Plus />}>
                <Link href="/teacher/new">Tạo bài học</Link>
              </GlassButton>
            ) : (
              courses.length > 0 && (
                <GlassButton asChild size="lg" material="clear" icon={<ArrowDown />}>
                  <a href="#open-courses">Khoá học</a>
                </GlassButton>
              )
            )}
          </div>
        </div>

        <OpenFeinHeroButton variant="stage" />
      </section>

      <section id="open-courses" aria-label="Khoá học">
        <div className="sd-section-header">
          <h2>Khoá học</h2>
          {signedIn && courses.length > 3 && (
            <Link href="/courses" className="sd-section-link">
              Xem tất cả {courses.length} khoá →
            </Link>
          )}
        </div>
        {/* Someone signed in has the whole catalogue on its own page. A guest sees every course here. */}
        <CatalogClient
          courses={courses}
          enrolledIds={enrolledIds}
          isTeacher={teacher}
          signedIn={signedIn}
          limit={signedIn ? 3 : undefined}
        />
      </section>
    </main>
  );
}
