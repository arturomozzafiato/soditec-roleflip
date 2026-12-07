import Link from 'next/link';
import { ArrowDown, Plus } from 'lucide-react';
import { currentUser, isTeacher, lmsStudentIdentity } from '@/lib/auth';
import { listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';
import CatalogClient from '@/components/lms/CatalogClient';
import OpenFeinHeroButton from '@/components/OpenFeinHeroButton';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const [studentId, user, teacher] = await Promise.all([
    lmsStudentIdentity(),
    currentUser(),
    isTeacher(),
  ]);
  const courses = listPublishedLMSCourses();
  const enrolledIds = studentId ? listStudentEnrollments(studentId).map((e) => e.courseId) : [];

  return (
    <main className="sd-container">
      <section
        className="sd-home-hero-grid"
        aria-label="SoDiTEC × RoleFlip"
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
            SoDiTEC × RoleFlip
          </span>
          <h1>
            {user ? (
              `Chào ${user.name.split(' ').slice(-2).join(' ')}.`
            ) : (
              <>
                Học sâu qua đối thoại
                <br />
                cùng Fein.
              </>
            )}
          </h1>
          <p style={{ maxWidth: '48ch' }}>
            Chạm vào <strong>Fein</strong> để trò chuyện trực tiếp bằng giọng nói tự nhiên và khám phá các
            khoá học tương tác của <strong>SoDiTEC</strong>.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 22 }}>
            <OpenFeinHeroButton />
            {courses.length > 0 ? (
              <a href="#open-courses" className="sd-btn-outline" style={{ minHeight: 44, padding: '9px 18px' }}>
                Khoá học <ArrowDown size={15} />
              </a>
            ) : teacher ? (
              <Link href="/teacher/ai-course" className="sd-btn-outline" style={{ minHeight: 44, padding: '9px 18px' }}>
                <Plus size={15} /> Tạo khoá học mới
              </Link>
            ) : (
              <Link href="/courses" className="sd-btn-outline" style={{ minHeight: 44, padding: '9px 18px' }}>
                Danh mục khoá học
              </Link>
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
        />
      </section>
    </main>
  );
}
