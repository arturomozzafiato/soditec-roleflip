import Link from 'next/link';
import {
  BookOpen,
  ChartNoAxesColumnIncreasing,
  Check,
  ChevronRight,
  CirclePlay,
  CopyPlus,
  FilePenLine,
  Flag,
  Layers3,
  Plus,
  Sparkles,
  UsersRound,
  Video,
} from 'lucide-react';
import { currentUser, isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { listLessons, listFinished, listAllRecentFinishedReports } from '@/lib/store';
import { stamp } from '@/lib/types';
import Login from '@/components/Login';
import Logout from '@/components/Logout';
import TeacherNav from '@/components/lms/TeacherNav';
import TeacherRecentReports from '@/components/TeacherRecentReports';

export const metadata = { title: 'Phòng giảng viên' };
export const dynamic = 'force-dynamic';

export default async function Teacher() {
  await requireAuthenticatedPage('/teacher');
  if (!(await isTeacher())) {
    const user = await currentUser();
    return <Login demoEnabled={isolatedDemo()} loggedInStudent={user?.role === 'student' ? user : null} />;
  }
  const lessons = listLessons();
  const finished = new Map(lessons.filter((l) => l.published).map((l) => [l.id, listFinished(l.id).length]));
  const completed = Array.from(finished.values()).reduce((a, b) => a + b, 0);
  const draftCount = lessons.filter((l) => !l.published).length;
  const recentReports = listAllRecentFinishedReports(25);
  return (
    <main className="shell studio-page">
      <TeacherNav />
      <div className="studio-page-heading">
        <div>
          <h1>Phòng giảng viên</h1>
        </div>
        <div className="actions" style={{ flexWrap: 'nowrap' }}>
          <Link className="btn" href="/teacher/ai-course">
            <Sparkles size={16} /> Tạo từ PDF
          </Link>
          <Link className="btn primary" href="/teacher/new">
            <Plus size={17} /> Tạo bài học
          </Link>
        </div>
      </div>
      <div className="studio-stats">
        <div>
          <span className="stat-icon moss">
            <BookOpen size={22} />
          </span>
          <span>
            <b>{lessons.length}</b>
            <small>Bài giảng</small>
          </span>
        </div>
        <div>
          <span className="stat-icon sky">
            <FilePenLine size={22} />
          </span>
          <span>
            <b>{draftCount}</b>
            <small>Bản nháp</small>
          </span>
        </div>
        <div>
          <span className="stat-icon marigold">
            <UsersRound size={22} />
          </span>
          <span>
            <b>{completed}</b>
            <small>Lượt học hoàn thành</small>
          </span>
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 16,
        }}
      >
        <a href="#teacher-recent-reports" className="btn small">
          Hộp thư báo cáo ({recentReports.length})
        </a>
        <a href="#studio-lessons-heading" className="btn small">
          Thư viện bài giảng ({lessons.length})
        </a>
      </div>
      <TeacherRecentReports initialReports={recentReports} />
      <section className="studio-library" aria-labelledby="studio-lessons-heading">
        <div className="studio-section-title">
          <h2 id="studio-lessons-heading">Bài giảng</h2>
          <span>{lessons.length} bài</span>
        </div>
        {lessons.length === 0 ? (
          <div className="panel" style={{ padding: '32px 24px', textAlign: 'center', color: '#475569' }}>
            Chưa có bài giảng nào.
          </div>
        ) : (
        <div className="studio-lessons">
          {lessons.map((l) => (
            <article className="studio-lesson" key={l.id}>
              <div className={'studio-thumb ' + (l.published ? 'published' : 'draft')} aria-hidden="true">
                {l.published ? <Video size={24} /> : <Layers3 size={24} />}
              </div>
              <div className="studio-lesson-info">
                <span className={'studio-status ' + (l.published ? 'published' : 'draft')}>
                  {l.published ? <Check size={12} /> : <FilePenLine size={12} />}
                  {l.published ? 'Đã xuất bản' : 'Bản nháp'}
                </span>
                <h3>{l.title}</h3>
                <p>
                  <span>
                    <CirclePlay size={13} />
                    {stamp(l.duration)}
                  </span>
                  <span>
                    <Flag size={13} />
                    {l.checkpoints.length} điểm dừng
                  </span>
                  {l.published && (
                    <span>
                      <UsersRound size={13} />
                      {finished.get(l.id) ?? 0} đã học xong
                    </span>
                  )}
                </p>
              </div>
              <div className="studio-lesson-actions">
                {l.published ? (
                  <>
                    <Link href={'/learn/' + l.id} className="btn small">
                      <CirclePlay size={15} /> Mở bài
                    </Link>
                    <Link href={'/teacher/edit/' + l.id} className="btn small">
                      <FilePenLine size={15} /> Chỉnh sửa
                    </Link>
                    <Link href={'/teacher/new?copy=' + l.id} className="btn small">
                      <CopyPlus size={15} /> Bản sao
                    </Link>
                    <Link href={'/teacher/reports/' + l.id} className="btn small primary">
                      <ChartNoAxesColumnIncreasing size={15} /> Báo cáo
                    </Link>
                  </>
                ) : (
                  <Link href={'/teacher/edit/' + l.id} className="btn small primary">
                    <FilePenLine size={15} /> Tiếp tục soạn
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
        )}
      </section>
    </main>
  );
}
