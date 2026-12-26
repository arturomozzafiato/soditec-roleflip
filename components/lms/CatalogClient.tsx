'use client';

import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Code2,
  Cpu,
  Globe,
  Lock,
  RotateCcw,
  Search,
  Sparkles,
  Workflow,
} from 'lucide-react';
import type { EnrollmentTrack, LMSCourse } from '@/lib/lms-types';
import { rememberEnroll, takePendingEnroll } from '@/lib/pending-enroll';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';

function trackLabelVi(track: EnrollmentTrack): string {
  if (track === 'honor') return 'Chứng nhận hoàn thành';
  if (track === 'verified') return 'Xác thực danh tính';
  return 'Học dự thính';
}

function countCourseUnits(course: LMSCourse): { units: number; roleflip: number } {
  let units = 0;
  let roleflip = 0;
  for (const sec of course.sections) {
    if (sec.hideFromLearners) continue;
    for (const sub of sec.subsections) {
      if (sub.hideFromLearners) continue;
      for (const u of sub.units) {
        if (!u.published || u.hideFromLearners) continue;
        units++;
        for (const c of u.components) {
          if (c.type === 'roleflip') roleflip++;
        }
      }
    }
  }
  return { units, roleflip };
}

function coverVisualForCourse(course: LMSCourse) {
  const num = course.number.toLowerCase();
  if (num.includes('dsa') || num.includes('it3011')) {
    return {
      gradient:
        'radial-gradient(circle at 86% 20%, rgba(56, 163, 241, 0.42) 0%, transparent 48%), linear-gradient(135deg, #072847 0%, #0b3b66 52%, #1267d6 100%)',
      domain: 'Cấu trúc dữ liệu & Giải thuật',
      Icon: Workflow,
    };
  }
  if (num.includes('ai') || num.includes('mi11')) {
    return {
      gradient:
        'radial-gradient(circle at 84% 22%, rgba(242, 183, 5, 0.34) 0%, transparent 46%), linear-gradient(135deg, #0b2948 0%, #164e87 56%, #1e78d6 100%)',
      domain: 'Trí tuệ Nhân tạo & Toán nền tảng',
      Icon: Cpu,
    };
  }
  if (num.includes('n8n') || num.includes('ftn')) {
    return {
      gradient:
        'radial-gradient(circle at 85% 20%, rgba(56, 189, 248, 0.32) 0%, transparent 48%), linear-gradient(135deg, #0f2942 0%, #0e5a8a 58%, #0284c7 100%)',
      domain: 'Kỹ thuật Phần mềm & Tự động hoá',
      Icon: Code2,
    };
  }
  if (num.includes('jp')) {
    return {
      gradient:
        'radial-gradient(circle at 85% 22%, rgba(242, 183, 5, 0.32) 0%, transparent 45%), linear-gradient(135deg, #10375c 0%, #1267d6 65%, #38a3f1 100%)',
      domain: 'Ngôn ngữ & Giao tiếp Học thuật',
      Icon: Globe,
    };
  }
  return {
    gradient:
      'radial-gradient(circle at 88% 18%, rgba(242, 183, 5, 0.3) 0%, transparent 45%), linear-gradient(135deg, #0b3b66 0%, #1267d6 68%, #2e8ef0 100%)',
    domain: 'Đánh giá & Luyện thi Đại cương',
    Icon: BookOpen,
  };
}

/** Opening a course can wait on the server, so the button says so instead of looking dead. */
function EnterCourseLabel() {
  const { pending } = useLinkStatus();
  return <span aria-live="polite">{pending ? 'Đang mở…' : 'Vào học'}</span>;
}

export default function CatalogClient({
  courses,
  enrolledIds: initialEnrolled,
  studentId = '',
  initialEnrolledOnly = false,
  isTeacher = false,
  signedIn,
}: {
  courses: LMSCourse[];
  enrolledIds: string[];
  studentId?: string;
  initialEnrolledOnly?: boolean;
  isTeacher?: boolean;
  signedIn: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [orgFilter, setOrgFilter] = useState('all');
  const [pacingFilter, setPacingFilter] = useState('all');
  const [enrolledOnly, setEnrolledOnly] = useState(initialEnrolledOnly);
  const [enrolledIds, setEnrolledIds] = useState<string[]>(initialEnrolled);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const orgs = Array.from(new Set(courses.map((c) => c.org)));
  const hasActiveFilter =
    query.trim().length > 0 || orgFilter !== 'all' || pacingFilter !== 'all' || enrolledOnly;

  const filtered = courses.filter((c) => {
    const q = query.trim().toLowerCase();
    const matchQ =
      !q ||
      c.title.toLowerCase().includes(q) ||
      c.number.toLowerCase().includes(q) ||
      c.org.toLowerCase().includes(q) ||
      c.shortDescription.toLowerCase().includes(q);
    const matchOrg = orgFilter === 'all' || c.org === orgFilter;
    const matchPacing = pacingFilter === 'all' || c.pacing === pacingFilter;
    const matchEnrolled = !enrolledOnly || enrolledIds.includes(c.id);
    return matchQ && matchOrg && matchPacing && matchEnrolled;
  });

  function resetFilters() {
    setQuery('');
    setOrgFilter('all');
    setPacingFilter('all');
    setEnrolledOnly(false);
  }

  function signInToEnroll(courseId: string) {
    rememberEnroll(courseId);
    router.push('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search));
  }

  async function enroll(course: LMSCourse) {
    if (busyId) return;
    if (!signedIn) {
      signInToEnroll(course.id);
      return;
    }
    const track: EnrollmentTrack = course.enrollmentTracks.includes('honor') ? 'honor' : 'audit';
    setBusyId(course.id);
    setMessage('');
    try {
      const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enroll', ...(studentId ? { studentId } : {}), track }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        signInToEnroll(course.id);
        return;
      }
      if (!res.ok) {
        setMessage(data.error || 'Không thể ghi danh khoá học.');
        return;
      }
      setEnrolledIds((prev) => Array.from(new Set([...prev, course.id])));
      setMessage(`Đã ghi danh thành công vào «${course.title}» (${trackLabelVi(track)}).`);
    } catch {
      setMessage('Kết nối tạm thời gián đoạn. Vui lòng bấm Ghi danh lại.');
    } finally {
      setBusyId(null);
    }
  }

  // Finish the enrollment a visitor started before signing in.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (!signedIn || resumedRef.current) return;
    resumedRef.current = true;
    const courseId = takePendingEnroll();
    const course = courses.find((c) => c.id === courseId);
    if (course && !course.invitationOnly && !enrolledIds.includes(course.id)) void enroll(course);
    // Runs once per visit; `enroll` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  if (courses.length === 0) {
    return (
      <div className="sd-catalog-empty" style={{ padding: '44px 24px' }}>
        <div className="sd-catalog-empty-icon" aria-hidden="true">
          <BookOpen size={22} />
        </div>
        <h3>Chưa có khoá học được mở</h3>
        <p style={{ maxWidth: '42ch', marginInline: 'auto' }}>
          {isTeacher
            ? 'Bắt đầu tạo khoá học mới từ đề cương PDF hoặc trong Studio.'
            : 'Bạn có thể thử bảng trắng, điểm dừng và truy vết trong bài học mẫu.'}
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-3">
          <GlassButton asChild size="md" material="tinted" className="bg-[#0b3b66] text-white">
            <Link href="/demo">Thử bài học mẫu</Link>
          </GlassButton>
          {isTeacher && (
            <GlassButton
              asChild
              size="md"
              material="clear"
              icon={<Sparkles />}
              iconPosition="start"
            >
              <Link href="/teacher/ai-course">Tạo khoá học mới</Link>
            </GlassButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="sd-catalog-toolbar">
        <label className="sd-catalog-search">
          <Search size={16} color="#475569" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm kiếm khoá học hoặc mã học phần…"
            aria-label="Tìm kiếm khoá học"
          />
          {query && (
            <button
              type="button"
              className="sd-catalog-clear-inline"
              onClick={() => setQuery('')}
              aria-label="Xoá từ khoá tìm kiếm"
            >
              ✕
            </button>
          )}
        </label>

        <div className="sd-catalog-filters">
          <select
            value={orgFilter}
            onChange={(e) => setOrgFilter(e.target.value)}
            aria-label="Lọc theo đơn vị"
          >
            <option value="all">Tất cả đơn vị ({orgs.length})</option>
            {orgs.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>

          <select
            value={pacingFilter}
            onChange={(e) => setPacingFilter(e.target.value)}
            aria-label="Lọc theo hình thức học"
          >
            <option value="all">Mọi hình thức học</option>
            <option value="self">Tự học linh hoạt</option>
            <option value="instructor">Có giảng viên hướng dẫn</option>
          </select>

          {enrolledIds.length > 0 && (
            <GlassTabs<'all' | 'enrolled'>
              aria-label="Lọc khoá học đã ghi danh"
              size="md"
              value={enrolledOnly ? 'enrolled' : 'all'}
              onValueChange={(v) => setEnrolledOnly(v === 'enrolled')}
              options={[
                { value: 'all', label: 'Tất cả' },
                { value: 'enrolled', label: `Của tôi (${enrolledIds.length})` },
              ]}
              className="!bg-[#0b3b66]/[0.07]"
              highlightClassName="bg-white/95 shadow-sm"
            />
          )}
        </div>
      </div>

      <div className="sd-catalog-status-bar">
        <span className="sd-catalog-count" data-testid="course-count">
          {hasActiveFilter
            ? `Hiển thị ${filtered.length} / ${courses.length} khoá học`
            : `${courses.length} khoá học đang mở`}
        </span>
        {hasActiveFilter && (
          <button type="button" className="sd-text-action" onClick={resetFilters}>
            <RotateCcw size={13} /> Xoá bộ lọc
          </button>
        )}
      </div>

      {message && (
        <div className="sd-catalog-toast" role="status">
          <CheckCircle2 size={16} />
          <span>{message}</span>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="sd-catalog-empty" role="status">
          <div className="sd-catalog-empty-icon">
            <Search size={22} />
          </div>
          <h3>Không tìm thấy khoá học phù hợp</h3>
          <p>
            Không có khoá học nào khớp với tiêu chí lọc hiện tại
            {query.trim() ? ` («${query.trim()}»)` : ''}. Hãy thử từ khoá khác hoặc đặt lại bộ lọc.
          </p>
          <GlassButton
            size="md"
            material="tinted"
            icon={<RotateCcw />}
            iconPosition="start"
            className="bg-[#0b3b66] text-white"
            onClick={resetFilters}
          >
            Xoá bộ lọc &amp; Xem tất cả ({courses.length})
          </GlassButton>
        </div>
      ) : (
        <div
          className="sd-course-grid"
          style={
            filtered.length === 1
              ? { gridTemplateColumns: 'minmax(0, 680px)' }
              : filtered.length === 2
                ? { gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 460px))' }
                : undefined
          }
        >
          {filtered.map((course, idx) => {
            const isEnrolled = enrolledIds.includes(course.id);
            const { units, roleflip } = countCourseUnits(course);
            const visual = coverVisualForCourse(course);
            const VisualIcon = visual.Icon;

            return (
              <article
                className="sd-course-card sd-stagger-item"
                style={{ ['--stagger-i' as string]: Math.min(idx, 8) }}
                key={course.id}
              >
                <div className={course.bannerSource ? 'sd-course-thumb sd-course-thumb--generated' : 'sd-course-thumb'}>
                  {course.bannerUrl ? (
                    <>
                      <img src={course.bannerUrl} alt={course.title} loading="lazy" />
                      {!course.bannerSource && <div className="sd-course-thumb-scrim" aria-hidden="true" />}
                    </>
                  ) : (
                    <div className="sd-course-thumb-art" style={{ background: visual.gradient }}>
                      <div className="sd-course-art-top" style={{ gap: 8 }}>
                        <span className="sd-course-art-domain" title={visual.domain}>
                          <VisualIcon size={13} /> {visual.domain}
                        </span>
                        <span className="sd-course-art-units" style={{ flexShrink: 0 }}>
                          {roleflip > 0 ? `${roleflip} bài Fein AI` : `${Math.max(1, units)} chuyên đề`}
                        </span>
                      </div>
                      <div
                        className="sd-course-art-watermark"
                        aria-hidden="true"
                        style={{ opacity: 0.14, bottom: 38 }}
                      >
                        {course.number}
                      </div>
                    </div>
                  )}
                  <div className="sd-course-badges">
                    {course.published === false && (
                      <span className="sd-chip amber">Bản nháp · chỉ giảng viên thấy</span>
                    )}
                    <span className="sd-chip">
                      {course.pacing === 'self' ? 'Tự học linh hoạt' : 'Có giảng viên'}
                    </span>
                    {course.enrollmentTracks.includes('honor') && (
                      <span className="sd-chip emerald">
                        <Award size={12} /> Cấp chứng chỉ
                      </span>
                    )}
                  </div>
                </div>

                <div className="sd-course-body">
                  <div className="sd-course-meta">
                    <span className="sd-course-meta-org" title={`${course.org} · ${course.number}`}>
                      <Building2 size={13} />
                      {course.org} · <strong>{course.number}</strong>
                    </span>
                    <span className="sd-course-meta-date">
                      <Calendar size={12} />
                      {new Date(course.startDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                    </span>
                  </div>

                  <h3>
                    <Link href={'/courses/' + encodeURIComponent(course.id) + '/about'}>{course.title}</Link>
                  </h3>
                  <p className="sd-course-desc">{course.shortDescription}</p>

                  <div className="sd-course-foot gap-2">
                    <GlassButton asChild size="md" material="clear" className="text-[#0b3b66]">
                      <Link href={'/courses/' + encodeURIComponent(course.id) + '/about'}>Chi tiết</Link>
                    </GlassButton>
                    {isEnrolled ? (
                      <GlassButton
                        asChild
                        size="md"
                        material="tinted"
                        icon={<CheckCircle2 />}
                        iconPosition="start"
                        className="bg-[#0b3b66] text-white"
                      >
                        <Link href={'/courses/' + encodeURIComponent(course.id)}>
                          <EnterCourseLabel />
                        </Link>
                      </GlassButton>
                    ) : course.invitationOnly ? (
                      <span className="sd-chip amber">
                        <Lock size={12} /> Chỉ theo thư mời
                      </span>
                    ) : (
                      <GlassButton
                        size="md"
                        material="tinted"
                        icon={<Sparkles />}
                        iconPosition="start"
                        className="bg-[#1267d6] text-white"
                        disabled={busyId === course.id}
                        onClick={() => void enroll(course)}
                      >
                        {busyId === course.id ? 'Đang ghi danh…' : 'Ghi danh ngay'}
                      </GlassButton>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
