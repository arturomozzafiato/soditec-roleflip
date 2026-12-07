'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpenCheck, Database, Layers, Mic, Sparkles, UsersRound, Video } from 'lucide-react';

const tabs = [
  { href: '/teacher', label: 'Bài giảng & Báo cáo', icon: Video, exact: true },
  { href: '/teacher/ai-course', label: 'Tạo khoá học AI (PDF)', icon: Sparkles, exact: false },
  { href: '/teacher/voice-studio', label: 'Phòng thu Giọng AI', icon: Mic, exact: false },
  { href: '/teacher/studio', label: 'CMS Studio', icon: Layers, exact: false },
  { href: '/teacher/libraries', label: 'Ngân hàng câu hỏi', icon: Database, exact: false },
  { href: '/teacher/instructor', label: 'Quản lý lớp & Thi', icon: UsersRound, exact: false },
];

export default function TeacherNav({
  courseId,
  studentViewHref,
}: {
  courseId?: string;
  studentViewHref?: string;
} = {}) {
  const path = usePathname();
  const [liveCourseId, setLiveCourseId] = useState(courseId || '');

  useEffect(() => {
    setLiveCourseId(courseId || '');
  }, [courseId]);

  useEffect(() => {
    function handleCourseChange(e: Event) {
      const detail = (e as CustomEvent<{ courseId?: string }>).detail;
      if (detail?.courseId) {
        setLiveCourseId(detail.courseId);
      }
    }
    window.addEventListener('rf-studio-course-change', handleCourseChange);
    return () => window.removeEventListener('rf-studio-course-change', handleCourseChange);
  }, []);

  const targetHref =
    studentViewHref ||
    (liveCourseId ? `/courses/${encodeURIComponent(liveCourseId)}` : '/courses');

  return (
    <div className="sd-teacher-subnav">
      <nav className="sd-teacher-pills" aria-label="Công cụ giảng viên">
        {tabs.map(({ href, label, icon: Icon, exact }) => {
          const active = exact ? path === href : path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={active ? 'active' : ''}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={15} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
      <Link href={targetHref} className="sd-btn-outline">
        <BookOpenCheck size={14} /> Xem trang học viên
      </Link>
    </div>
  );
}
