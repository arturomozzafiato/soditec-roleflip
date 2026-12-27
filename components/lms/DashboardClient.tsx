'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  Hash,
  MoreVertical,
  Play,
  Trash2,
} from 'lucide-react';
import type { LMSCourse, LMSEnrollment } from '@/lib/lms-types';

type EnrolledCard = {
  course: LMSCourse;
  enrollment: LMSEnrollment;
  progressPercent: number;
};

export default function DashboardClient({
  initial,
  studentId = '202614819',
}: {
  initial: EnrolledCard[];
  studentId?: string;
}) {
  const [items, setItems] = useState(initial);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function toggleEmail(courseId: string, current: boolean) {
    setBusyId(courseId);
    try {
      await fetch('/api/lms/courses/' + encodeURIComponent(courseId) + '/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_email', studentId, emailOptIn: !current }),
      });
      setItems((prev) =>
        prev.map((x) =>
          x.course.id === courseId
            ? { ...x, enrollment: { ...x.enrollment, emailOptIn: !current } }
            : x,
        ),
      );
      setMenuOpen(null);
    } finally {
      setBusyId(null);
    }
  }

  async function unenroll(courseId: string) {
    setBusyId(courseId);
    try {
      await fetch('/api/lms/courses/' + encodeURIComponent(courseId) + '/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unenroll', studentId }),
      });
      setItems((prev) => prev.filter((x) => x.course.id !== courseId));
      setMenuOpen(null);
    } finally {
      setBusyId(null);
    }
  }

  if (!items.length) {
    return (
      <div className="sd-rf-card" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <h3>Bạn chưa ghi danh khoá học nào</h3>
          <p style={{ color: '#475569', fontSize: '0.88rem', marginTop: 4 }}>
            Khám phá danh mục khoá học SoDiTEC để bắt đầu học tập ngay.
          </p>
        </div>
        <Link href="/courses" className="sd-btn-primary">
          Khám phá khoá học <ArrowRight size={16} />
        </Link>
      </div>
    );
  }

  return (
    <div className="sd-course-grid">
      {items.map(({ course, enrollment, progressPercent }) => {
        const startLabel = new Date(course.startDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
        return (
          <article className="sd-course-card" key={course.id}>
            <div className="sd-course-thumb">
              {course.bannerUrl ? (
                <img src={course.bannerUrl} alt={course.title} />
              ) : (
                <div className="sd-course-thumb-fallback">
                  <span style={{ fontSize: '0.74rem', fontWeight: 700, opacity: 0.85 }}>
                    {course.org} · {course.number}
                  </span>
                  <strong style={{ fontSize: '1.2rem', lineHeight: 1.25 }}>{course.title}</strong>
                </div>
              )}
              <div className="sd-course-badges">
                <span className="sd-chip">
                  {course.pacing === 'self' ? 'Tự học' : 'Có giảng viên'}
                </span>
                <span className={'sd-chip ' + (enrollment.track === 'honor' ? 'emerald' : 'amber')}>
                  <Award size={12} />
                  {enrollment.track === 'honor' ? 'Hệ chứng nhận' : 'Dự thính'}
                </span>
              </div>
            </div>

            <div className="sd-course-body">
              <div className="sd-course-meta">
                <span>
                  <Building2 size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {course.org}
                </span>
                <span>
                  <Hash size={13} style={{ verticalAlign: '-2px', marginRight: 2 }} />
                  {course.number}
                </span>
                <span>
                  <Calendar size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {startLabel}
                </span>
              </div>

              <h3>
                <Link href={'/courses/' + encodeURIComponent(course.id)}>{course.title}</Link>
              </h3>
              <p className="sd-course-desc">{course.shortDescription}</p>

              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.76rem',
                    color: '#475569',
                    marginBottom: 5,
                  }}
                >
                  <span>Tiến độ điểm tích luỹ</span>
                  <strong style={{ color: 'var(--apple-ink)' }}>{progressPercent}%</strong>
                </div>
                <div className="sd-progress-bar">
                  <i style={{ width: `${Math.max(4, progressPercent)}%` }} />
                </div>
              </div>

              <div className="sd-course-foot">
                <Link
                  href={'/courses/' + encodeURIComponent(course.id)}
                  className="sd-btn-primary"
                  style={{ flex: 1 }}
                >
                  <Play size={14} fill="currentColor" /> Vào khoá học
                </Link>
                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="sd-icon-btn"
                    aria-label={`Tuỳ chọn cho ${course.title}`}
                    onClick={() => setMenuOpen(menuOpen === course.id ? null : course.id)}
                  >
                    <MoreVertical size={16} />
                  </button>
                  {menuOpen === course.id && (
                    <div
                      style={{
                        position: 'absolute',
                        right: 0,
                        bottom: '42px',
                        width: 210,
                        background: '#fff',
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        boxShadow: '0 10px 25px rgba(0,0,0,0.12)',
                        padding: 6,
                        zIndex: 20,
                        display: 'grid',
                        gap: 4,
                      }}
                    >
                      <button
                        type="button"
                        className="sd-btn-outline"
                        style={{ justifyContent: 'flex-start', border: 0 }}
                        disabled={busyId === course.id}
                        onClick={() => void toggleEmail(course.id, enrollment.emailOptIn)}
                      >
                        <Bell size={14} />
                        {enrollment.emailOptIn ? 'Tắt thông báo Email' : 'Bật thông báo Email'}
                      </button>
                      <button
                        type="button"
                        className="sd-btn-outline"
                        style={{ justifyContent: 'flex-start', border: 0, color: '#e11d48' }}
                        disabled={busyId === course.id}
                        onClick={() => void unenroll(course.id)}
                      >
                        <Trash2 size={14} /> Huỷ ghi danh
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
