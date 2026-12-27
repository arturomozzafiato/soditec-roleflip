import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Award, Calendar, Globe, Lock, Play } from 'lucide-react';
import EnrollButton from '@/components/lms/EnrollButton';
import { isTeacher, lmsStudentIdentity, requireAuthenticatedPage } from '@/lib/auth';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { getEnrollment, getLMSCourse, isCoursePublic } from '@/lib/lms-store';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ courseId: string }> }) {
  try {
    await restoreDatabaseFromR2IfNeeded();
    const course = getLMSCourse(decodeURIComponent((await params).courseId));
    return isCoursePublic(course)
      ? { title: course.title, description: course.shortDescription || undefined }
      : { title: 'Khoá học' };
  } catch {
    return { title: 'Khoá học' };
  }
}

export default async function CourseAboutPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const id = decodeURIComponent(courseId);
  await requireAuthenticatedPage('/courses/' + encodeURIComponent(id) + '/about');
  let course;
  try {
    course = getLMSCourse(id);
  } catch {
    notFound();
  }
  const [studentId, teacher] = await Promise.all([lmsStudentIdentity(), isTeacher()]);
  if (!teacher && !isCoursePublic(course)) notFound();
  const enrolled = getEnrollment(course.id, studentId);

  return (
    <main className="sd-container">
      <Link href="/courses" className="sd-btn-outline" style={{ marginBottom: 18 }}>
        <ArrowLeft size={15} /> Danh mục khoá học
      </Link>

      <section className="sd-hero-bento" style={{ gridTemplateColumns: '1.2fr 0.85fr' }}>
        <div>
          <span className="sd-hero-badge">
            {course.org} · {course.number} · {course.run}
          </span>
          <h1>{course.title}</h1>
          <p>{course.shortDescription}</p>
          <div className="sd-hero-actions">
            {enrolled ? (
              <Link href={'/courses/' + encodeURIComponent(course.id)} className="sd-btn-cta">
                <Play size={15} fill="currentColor" /> Vào học
              </Link>
            ) : teacher ? (
              <Link href={'/courses/' + encodeURIComponent(course.id)} className="sd-btn-cta">
                <Play size={15} fill="currentColor" /> Xem nội dung
              </Link>
            ) : course.invitationOnly ? (
              <span className="sd-btn-outline">
                <Lock size={15} /> Chỉ dành cho người được mời
              </span>
            ) : (
              <EnrollButton courseId={course.id} />
            )}
            {teacher && (
              <Link href={'/teacher/studio?courseId=' + encodeURIComponent(course.id)} className="sd-btn-outline">
                Chỉnh sửa khoá học
              </Link>
            )}
          </div>
        </div>

        <div className="sd-hero-panel">
          {course.bannerUrl ? (
            <img
              src={course.bannerUrl}
              alt={course.title}
              style={{
                width: '100%',
                borderRadius: 12,
                marginBottom: 14,
                aspectRatio: '16/10',
                objectFit: 'cover',
              }}
            />
          ) : null}
          <div style={{ display: 'grid', gap: 10, fontSize: '0.86rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--apple-muted)' }}>
                <Calendar size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Bắt đầu
              </span>
              <strong>{course.startDate ? new Date(course.startDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Đang cập nhật'}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--apple-muted)' }}>
                <Globe size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Hình thức
              </span>
              <strong>
                {course.pacing === 'self' ? 'Tự học linh hoạt' : 'Có giảng viên hướng dẫn'}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: 'var(--apple-muted)' }}>
                <Award size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                Chế độ ghi danh
              </span>
              <strong>
                {course.enrollmentTracks
                  .map((t) => (t === 'honor' ? 'Chứng nhận' : t === 'verified' ? 'Xác thực' : 'Dự thính'))
                  .join(' · ')}
              </strong>
            </div>
          </div>
        </div>
      </section>

      {course.overviewHtml &&
      course.overviewHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() !==
        course.shortDescription.replace(/\s+/g, ' ').trim() && (
        <section
          className="panel sd-rich-text"
          style={{ marginTop: 24, lineHeight: 1.7 }}
          dangerouslySetInnerHTML={{ __html: course.overviewHtml }}
        />
      )}
    </main>
  );
}
