'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { MathText } from '@/components/MathText';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  Code2,
  Eye,
  FileText,
  Flag,
  Lock,
  MessageSquare,
  Play,
  Presentation,
  Send,
  Sparkles,
  Terminal,
  Video,
} from 'lucide-react';
import type {
  CourseSubsection,
  CourseUnit,
  DiscussionPost,
  LMSCourse,
  LMSEnrollment,
  ProblemSubmissionRecord,
  TimedExamAttempt,
  UnitComponent,
} from '@/lib/lms-types';
import { stamp } from '@/lib/types';

type ProgressSummary = {
  overallPercent: number;
  passed: boolean;
  categoryBreakdown: {
    id: string;
    name: string;
    weight: number;
    dropCount: number;
    averagePercent: number;
    itemCount: number;
  }[];
  sectionDetails: {
    id: string;
    title: string;
    subsections: { id: string; title: string; earned: number; possible: number }[];
  }[];
  submissions: ProblemSubmissionRecord[];
};

function formatStudentLabel(id: string | undefined, enrollment: LMSEnrollment | null): string {
  if (enrollment?.studentName && !enrollment.studentName.startsWith('Sinh viên guest')) {
    return enrollment.studentName;
  }
  if (!id || id.startsWith('guest:')) return 'Học viên trải nghiệm';
  return id;
}

function trackLabelVi(track: string | undefined): string {
  if (track === 'honor') return 'Chứng nhận hoàn thành';
  if (track === 'verified') return 'Xác thực danh tính';
  return 'Học dự thính';
}

const COMP_TYPE_LABELS: Record<string, string> = {
  html: 'Bài đọc',
  pdf: 'Slide PDF',
  video: 'Video bài giảng',
  roleflip: 'Bảng trắng Fein AI',
  problem: 'Bài tập chấm điểm',
  coderunner: 'Chấm Code tự động',
  ora: 'Tự luận Rubric',
  quiz_navigation: 'Bản đồ câu hỏi',
  exam_result: 'Kết quả bài thi',
  zoom_lti: 'Lớp trực tuyến',
};

export default function CoursewareClient({
  course,
  initialEnrollment,
  initialProgress,
  initialAttempts,
  initialDiscussions,
  isTeacher,
  defaultStudentId = '202614819',
}: {
  course: LMSCourse;
  initialEnrollment: LMSEnrollment | null;
  initialProgress: ProgressSummary;
  initialAttempts: TimedExamAttempt[];
  initialDiscussions: DiscussionPost[];
  isTeacher: boolean;
  defaultStudentId?: string;
}) {
  const [tab, setTab] = useState<'course' | 'player' | 'progress' | 'discussion' | 'textbooks' | 'cert'>('course');
  const [viewAs, setViewAs] = useState<'learner' | 'staff'>(isTeacher ? 'staff' : 'learner');
  const [specificMssv] = useState(defaultStudentId);
  const [enrollment, setEnrollment] = useState<LMSEnrollment | null>(initialEnrollment);
  const [progress, setProgress] = useState<ProgressSummary>(initialProgress);
  const [attempts, setAttempts] = useState<TimedExamAttempt[]>(initialAttempts);
  const [discussions, setDiscussions] = useState<DiscussionPost[]>(initialDiscussions);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(course.sections.map((s, i) => [s.id, i <= 1])),
  );
  const [dismissedUpdate, setDismissedUpdate] = useState(false);

  // Active sequence state + flat course-wide unit list for seamless Trước/Tiếp navigation
  const allSubsections = course.sections.flatMap((s) => s.subsections);
  const [activeSubId, setActiveSubId] = useState<string>(
    allSubsections[1]?.id || allSubsections[0]?.id || '',
  );
  const [activeUnitIdx, setActiveUnitIdx] = useState(0);
  const [oraStepIdx, setOraStepIdx] = useState<Record<string, number>>({});

  const activeSub: CourseSubsection | undefined =
    allSubsections.find((s) => s.id === activeSubId) || allSubsections[0];
  const visibleUnits: CourseUnit[] = (activeSub?.units || []).filter(
    (u) => viewAs === 'staff' || (u.published && !u.hideFromLearners),
  );
  const activeUnit: CourseUnit | undefined = visibleUnits[activeUnitIdx] || visibleUnits[0];

  // Problem & component interaction state
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [showAnswers, setShowAnswers] = useState<Record<string, boolean>>({});
  const [debugOpen, setDebugOpen] = useState<Record<string, boolean>>({});
  const [codeInputs, setCodeInputs] = useState<Record<string, string>>({});
  const [codeResults, setCodeResults] = useState<
    Record<string, { name: string; input: string; expected: string; actual: string; passed: boolean }[]>
  >({});
  const [oraTexts, setOraTexts] = useState<Record<string, string>>({});

  // Timed Exam countdown
  const activeAttempt = attempts.find((a) => a.subsectionId === activeSub?.id);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!activeSub?.timedExamMinutes || activeAttempt?.status !== 'in_progress') {
      setSecondsLeft(null);
      return;
    }
    const totalSec = (activeSub.timedExamMinutes + (activeAttempt.allowanceMinutes || 0)) * 60;
    const elapsed = Math.floor((Date.now() - Date.parse(activeAttempt.startedAt)) / 1000);
    setSecondsLeft(Math.max(0, totalSec - elapsed));
    const t = setInterval(() => {
      const el = Math.floor((Date.now() - Date.parse(activeAttempt.startedAt)) / 1000);
      setSecondsLeft(Math.max(0, totalSec - el));
    }, 1000);
    return () => clearInterval(t);
  }, [activeSub?.id, activeSub?.timedExamMinutes, activeAttempt?.status, activeAttempt?.startedAt, activeAttempt?.allowanceMinutes]);

  // Discussion composer
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [discError, setDiscError] = useState('');

  const subByComp = new Map(progress.submissions.map((s) => [s.componentId, s]));

  function openSubsection(subId: string, unitIndex = 0) {
    setActiveSubId(subId);
    setActiveUnitIdx(unitIndex);
    setTab('player');
  }

  async function toggleBookmark(unitId: string) {
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bookmark', studentId: specificMssv, unitId }),
    });
    const data = await res.json();
    if (data.enrollment) setEnrollment(data.enrollment);
  }

  async function markUnitComplete(unitId: string) {
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'complete_unit', studentId: specificMssv, unitId }),
    });
    const data = await res.json();
    if (data.enrollment) setEnrollment(data.enrollment);
  }

  async function submitProblem(compId: string, ans: unknown) {
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'problem', componentId: compId, studentId: specificMssv, answer: ans }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback((f) => ({ ...f, [compId]: data.error || 'Lỗi nộp bài.' }));
      return;
    }
    setFeedback((f) => ({
      ...f,
      [compId]: `${data.result.message} (Điểm đạt được: ${data.submission.score}/${data.submission.maxScore})`,
    }));
    if (data.progress) {
      setProgress(data.progress);
    } else if (data.submission) {
      setProgress((prev) => ({
        ...prev,
        submissions: [
          ...prev.submissions.filter((s) => s.componentId !== compId),
          data.submission,
        ],
      }));
    }
  }

  async function submitCode(compId: string, starter: string) {
    const code = codeInputs[compId] ?? starter;
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'coderunner', componentId: compId, studentId: specificMssv, code }),
    });
    const data = await res.json();
    if (data.testResults) setCodeResults((r) => ({ ...r, [compId]: data.testResults }));
    if (data.progress) setProgress(data.progress);
  }

  async function submitORA(compId: string) {
    const text = oraTexts[compId] || '';
    if (!text.trim()) return;
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'ora',
        componentId: compId,
        studentId: specificMssv,
        responseText: text,
        step: 'staff',
      }),
    });
    const data = await res.json();
    if (data.progress) setProgress(data.progress);
    setFeedback((f) => ({ ...f, [compId]: 'Đã nộp bài tự luận ORA. Đang chờ giảng viên/TA chấm theo Rubric.' }));
  }

  async function startTimedExam(subId: string) {
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'timed_exam_start', subsectionId: subId, studentId: specificMssv }),
    });
    const data = await res.json();
    if (data.attempt) {
      setAttempts((prev) => [...prev.filter((a) => a.subsectionId !== subId), data.attempt]);
    }
  }

  async function finishTimedExam(subId: string) {
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'timed_exam_finish', subsectionId: subId, studentId: specificMssv }),
    });
    const data = await res.json();
    if (data.attempt) {
      setAttempts((prev) => [...prev.filter((a) => a.subsectionId !== subId), data.attempt]);
    }
    if (data.progress) setProgress(data.progress);
  }

  async function createDiscussion(e: React.FormEvent) {
    e.preventDefault();
    setDiscError('');
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/discussions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: postTitle, body: postBody, authorId: specificMssv }),
    });
    const data = await res.json();
    if (!res.ok) {
      setDiscError(data.error || 'Không thể đăng bài.');
      return;
    }
    setDiscussions((d) => [data.post, ...d]);
    setPostTitle('');
    setPostBody('');
  }

  async function sendReply(postId: string) {
    const bodyText = (replyDrafts[postId] || '').trim();
    if (!bodyText) return;
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/discussions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reply', postId, body: bodyText }),
    });
    const data = await res.json();
    if (data.post) {
      setDiscussions((prev) => prev.map((p) => (p.id === postId ? data.post : p)));
      setReplyDrafts((r) => ({ ...r, [postId]: '' }));
    }
  }

  function isSubLocked(sub: CourseSubsection): boolean {
    if (viewAs === 'staff' || !course.advancedSettings.enablePrerequisites || !sub.prerequisiteSubsectionId)
      return false;
    const reqSub = allSubsections.find((s) => s.id === sub.prerequisiteSubsectionId);
    if (!reqSub) return false;
    if (reqSub.timedExamMinutes) {
      const att = attempts.find((a) => a.subsectionId === reqSub.id);
      return att?.status !== 'submitted' && att?.status !== 'timed_out';
    }
    return false;
  }

  const flatCourseUnits: { subId: string; subTitle: string; unitIdx: number; unit: CourseUnit }[] = [];
  for (const sec of course.sections) {
    if (viewAs !== 'staff' && sec.hideFromLearners) continue;
    for (const sub of sec.subsections) {
      if (viewAs !== 'staff' && sub.hideFromLearners) continue;
      if (isSubLocked(sub)) continue;
      const uList = sub.units.filter((u) => viewAs === 'staff' || (u.published && !u.hideFromLearners));
      uList.forEach((u, idx) => {
        flatCourseUnits.push({ subId: sub.id, subTitle: sub.title, unitIdx: idx, unit: u });
      });
    }
  }
  const currentFlatIdx = flatCourseUnits.findIndex(
    (item) => item.subId === activeSub?.id && item.unit.id === activeUnit?.id,
  );
  const prevFlat = currentFlatIdx > 0 ? flatCourseUnits[currentFlatIdx - 1] : null;
  const nextFlat =
    currentFlatIdx >= 0 && currentFlatIdx < flatCourseUnits.length - 1
      ? flatCourseUnits[currentFlatIdx + 1]
      : null;

  const studentDisplayLabel = formatStudentLabel(specificMssv, enrollment);

  return (
    <main className="sd-container">
      {/* Top Course Breadcrumb & Role Switcher */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Link href="/courses" className="sd-btn-outline">
            <ArrowLeft size={15} /> Danh mục khoá học
          </Link>
          <span className="sd-chip">
            {course.org} · {course.number}
          </span>
          <h1 style={{ fontSize: '1.45rem', fontWeight: 600, letterSpacing: '-0.025em', color: '#1d1d1f' }}>
            {course.title}
          </h1>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {isTeacher && (
            <>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  background: '#fff',
                  border: '1px solid #cbd5e1',
                  borderRadius: 10,
                  padding: '5px 10px',
                  fontSize: '0.8rem',
                }}
              >
                <Eye size={14} color="#0071e3" />
                <span>Chế độ xem:</span>
                <select
                  value={viewAs}
                  onChange={(e) => setViewAs(e.target.value as 'learner' | 'staff')}
                  style={{ border: 0, fontWeight: 600, color: '#0071e3', background: 'transparent' }}
                >
                  <option value="staff">Giảng viên</option>
                  <option value="learner">Học viên ({studentDisplayLabel})</option>
                </select>
              </div>
              <Link href="/teacher/studio" className="sd-btn-outline">
                <Presentation size={14} /> Mở Studio
              </Link>
              <Link href="/teacher/instructor" className="sd-btn-primary">
                Quản lý lớp &amp; Thi
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Course Navigation Tabs (Single Clean Row on Desktop, Smooth Scroll on Mobile) */}
      <div
        role="tablist"
        aria-label="Mục khoá học"
        style={{
          display: 'flex',
          flexWrap: 'nowrap',
          overflowX: 'auto',
          gap: 4,
          background: '#fff',
          border: '1px solid #e2e8f0',
          borderRadius: 14,
          padding: 5,
          marginBottom: 22,
          scrollbarWidth: 'none',
        }}
      >
        {(
          [
            ['course', 'Đề cương', BookOpen],
            ['player', 'Bài học & Bài tập', Video],
            ['progress', `Tiến độ (${progress.overallPercent}%)`, Flag],
            ['discussion', `Thảo luận (${discussions.length})`, MessageSquare],
            ['textbooks', 'Tài liệu & Đánh dấu', FileText],
            ['cert', 'Chứng chỉ', Award],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 13px',
              borderRadius: 10,
              border: 0,
              fontSize: '0.83rem',
              fontWeight: tab === id ? 600 : 500,
              background: tab === id ? '#1267d6' : 'transparent',
              color: tab === id ? '#ffffff' : '#52637a',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: COURSE OUTLINE */}
      {tab === 'course' && (
        <div className="sd-courseware-layout">
          <div style={{ display: 'grid', gap: 16 }}>
            {!dismissedUpdate && course.updates[0] && (
              <div
                style={{
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 16,
                  padding: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <strong style={{ color: '#003366' }}>{course.updates[0].title}</strong>
                  <button
                    type="button"
                    className="sd-btn-outline"
                    style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                    onClick={() => setDismissedUpdate(true)}
                  >
                    Ẩn thông báo
                  </button>
                </div>
                <div
                  style={{ fontSize: '0.88rem', color: '#1e293b', lineHeight: 1.6 }}
                  dangerouslySetInnerHTML={{ __html: course.updates[0].html }}
                />
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>Cấu trúc chương trình học</h2>
              <button
                type="button"
                className="sd-btn-outline"
                onClick={() => {
                  const allOpen = course.sections.every((s) => openSections[s.id]);
                  setOpenSections(Object.fromEntries(course.sections.map((s) => [s.id, !allOpen])));
                }}
              >
                {course.sections.every((s) => openSections[s.id]) ? 'Thu gọn tất cả' : 'Mở rộng tất cả'}
              </button>
            </div>

            {course.sections
              .filter((sec) => viewAs === 'staff' || !sec.hideFromLearners)
              .map((sec) => {
                const isOpen = !!openSections[sec.id];
                return (
                  <section
                    key={sec.id}
                    style={{
                      background: '#fff',
                      border: '1px solid #e2e8f0',
                      borderRadius: 16,
                      overflow: 'hidden',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenSections((o) => ({ ...o, [sec.id]: !isOpen }))}
                      style={{
                        width: '100%',
                        padding: '15px 18px',
                        border: 0,
                        background: isOpen ? '#f8fafc' : '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        textAlign: 'left',
                        fontWeight: 700,
                        color: '#0f172a',
                      }}
                    >
                      <span>{sec.title}</span>
                      {isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </button>

                    {isOpen && (
                      <div style={{ borderTop: '1px solid #e2e8f0', padding: '8px 14px 14px', display: 'grid', gap: 8 }}>
                        {sec.subsections
                          .filter((sub) => viewAs === 'staff' || !sub.hideFromLearners)
                          .map((sub) => {
                            const locked = isSubLocked(sub);
                            return (
                              <div
                                key={sub.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 12,
                                  padding: '11px 14px',
                                  borderRadius: 12,
                                  border: '1px solid #e2e8f0',
                                  background: locked ? '#f8fafc' : '#ffffff',
                                }}
                              >
                                <div>
                                  <div style={{ fontWeight: 650, fontSize: '0.92rem', color: '#0f172a' }}>
                                    {locked && <Lock size={13} style={{ marginRight: 6, verticalAlign: '-1px' }} />}
                                    {sub.title}
                                  </div>
                                  <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                                    {sub.units.some((u) =>
                                      u.components.some((c) => ['problem', 'coderunner', 'ora'].includes(c.type)),
                                    ) ? (
                                      <span className="sd-chip indigo">Bài tập tính điểm</span>
                                    ) : sub.units.some((u) => u.components.some((c) => c.type === 'roleflip')) ? (
                                      <span className="sd-chip indigo">Đối thoại kiểm chứng Fein AI</span>
                                    ) : null}
                                    {sub.timedExamMinutes && (
                                      <span className="sd-chip amber">
                                        <Clock3 size={11} /> Thi tính giờ {sub.timedExamMinutes}p
                                      </span>
                                    )}
                                    <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
                                      {sub.units.length} bài học
                                    </span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="sd-btn-primary"
                                  disabled={locked}
                                  onClick={() => openSubsection(sub.id, 0)}
                                >
                                  {locked ? 'Cần hoàn thành bài trước' : 'Mở bài'}
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>
                );
              })}
          </div>

          <aside style={{ display: 'grid', gap: 16 }}>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18 }}>
              <button
                type="button"
                className="sd-btn-primary"
                style={{ width: '100%' }}
                onClick={() => openSubsection(activeSubId, 0)}
              >
                <Play size={15} fill="currentColor" /> Tiếp tục bài đang học
              </button>
              <div style={{ marginTop: 16, fontSize: '0.84rem', display: 'grid', gap: 8 }}>
                <strong style={{ color: '#003366' }}>Tiện ích học tập</strong>
                <button
                  type="button"
                  className="sd-btn-outline"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => setTab('textbooks')}
                >
                  <Bookmark size={14} /> Bài đã đánh dấu ({enrollment?.bookmarkedUnitIds.length || 0})
                </button>
                <button
                  type="button"
                  className="sd-btn-outline"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => setDismissedUpdate(false)}
                >
                  <FileText size={14} /> Thông báo môn học ({course.updates.length})
                </button>
              </div>
            </div>

            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18, fontSize: '0.84rem' }}>
              <strong style={{ color: '#003366', display: 'block', marginBottom: 8 }}>Mốc thời gian</strong>
              <p style={{ color: '#475569' }}>
                Bắt đầu: <b>{new Date(course.startDate).toLocaleDateString('vi-VN')}</b>
              </p>
              <p style={{ color: '#475569', marginTop: 4 }}>
                Kết thúc: <b>{new Date(course.endDate).toLocaleDateString('vi-VN')}</b>
              </p>
              <p style={{ color: '#475569', marginTop: 4 }}>
                Lịch trình: <b>{course.pacing === 'self' ? 'Tự học linh hoạt' : 'Có giảng viên hướng dẫn'}</b>
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 2: SEQUENCE PLAYER */}
      {tab === 'player' && activeSub && (
        <div style={{ display: 'grid', gap: 16 }}>
          {/* Sequence Bar */}
          <div
            style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: 16,
              padding: 12,
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {visibleUnits.map((u, idx) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setActiveUnitIdx(idx);
                  }}
                  style={{
                    padding: '8px 13px',
                    borderRadius: 10,
                    border: '1px solid ' + (idx === activeUnitIdx ? '#0071e3' : 'rgba(0,0,0,0.1)'),
                    background: idx === activeUnitIdx ? '#0071e3' : '#f5f5f7',
                    color: idx === activeUnitIdx ? '#fff' : '#1d1d1f',
                    fontSize: '0.83rem',
                    fontWeight: 650,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  {enrollment?.completedUnitIds.includes(u.id) && <CheckCircle2 size={14} />}
                  {u.title}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {activeUnit && (() => {
                const isBookmarked = Boolean(enrollment?.bookmarkedUnitIds.includes(activeUnit.id));
                return (
                  <button
                    type="button"
                    className="sd-btn-outline"
                    aria-pressed={isBookmarked}
                    onClick={() => void toggleBookmark(activeUnit.id)}
                    style={
                      isBookmarked
                        ? { background: '#eff6ff', borderColor: '#93c5fd', color: '#0b3b66', fontWeight: 600 }
                        : undefined
                    }
                  >
                    <Bookmark size={14} fill={isBookmarked ? '#1267d6' : 'none'} color={isBookmarked ? '#1267d6' : 'currentColor'} />
                    {isBookmarked ? 'Đã đánh dấu' : 'Đánh dấu bài'}
                  </button>
                );
              })()}
              <button
                type="button"
                className="sd-btn-outline"
                disabled={!prevFlat}
                onClick={() => {
                  if (prevFlat) openSubsection(prevFlat.subId, prevFlat.unitIdx);
                }}
              >
                <ArrowLeft size={14} /> Bài trước
              </button>
              <button
                type="button"
                className="sd-btn-outline"
                disabled={!nextFlat}
                onClick={() => {
                  if (nextFlat) openSubsection(nextFlat.subId, nextFlat.unitIdx);
                }}
              >
                Bài tiếp <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {/* Timed Exam Banner if applicable */}
          {activeSub.timedExamMinutes && (
            <div
              style={{
                background: '#1d1d1f',
                color: '#fff',
                borderRadius: 16,
                padding: '14px 20px',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <div>
                <strong>Kỳ thi giới hạn thời gian · {activeSub.title}</strong>
                <div style={{ fontSize: '0.82rem', color: '#cbd5e1', marginTop: 2 }}>
                  Thời gian làm bài: {activeSub.timedExamMinutes} phút
                  {activeAttempt?.allowanceMinutes ? ` (+${activeAttempt.allowanceMinutes} phút bù giờ)` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {secondsLeft !== null && (
                  <span className="sd-chip amber" style={{ fontSize: '0.9rem' }}>
                    <Clock3 size={14} /> Còn lại: {stamp(secondsLeft)}
                  </span>
                )}
                {!activeAttempt || activeAttempt.status === 'reset' ? (
                  <button
                    type="button"
                    className="sd-btn-cta"
                    onClick={() => void startTimedExam(activeSub.id)}
                  >
                    Bắt đầu tính giờ làm bài
                  </button>
                ) : activeAttempt.status === 'in_progress' ? (
                  <button
                    type="button"
                    className="sd-btn-cta"
                    onClick={() => void finishTimedExam(activeSub.id)}
                  >
                    Kết thúc &amp; Nộp bài thi
                  </button>
                ) : (
                  <span className="sd-chip emerald">Đã nộp bài thi</span>
                )}
              </div>
            </div>
          )}

          {/* Unit Components */}
          {activeUnit ? (
            <div style={{ display: 'grid', gap: 18 }}>
              {activeUnit.components.map((comp) => (
                <div
                  key={comp.id}
                  style={{
                    background: '#fff',
                    border: '1px solid #e2e8f0',
                    borderRadius: 18,
                    padding: 22,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 14,
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <h3 style={{ fontSize: '1.08rem', fontWeight: 600, color: '#1d1d1f' }}>{comp.title}</h3>
                    <span className="sd-chip">{COMP_TYPE_LABELS[comp.type] || comp.type}</span>
                  </div>

                  {comp.type === 'html' && comp.html && (
                    <div style={{ lineHeight: 1.65 }} dangerouslySetInnerHTML={{ __html: comp.html }} />
                  )}

                  {comp.type === 'pdf' && comp.url && (
                    <div style={{ display: 'grid', gap: 10 }}>
                      <iframe
                        src={comp.url}
                        title={comp.title}
                        style={{ width: '100%', height: 520, border: '1px solid #e2e8f0', borderRadius: 12 }}
                      />
                      <a href={comp.url} download className="sd-btn-outline" style={{ width: 'fit-content' }}>
                        Tải về PDF
                      </a>
                    </div>
                  )}

                  {comp.type === 'roleflip' && comp.roleflipLessonId && (
                    <div
                      style={{
                        background: '#f5f5f7',
                        border: '1px solid rgba(0, 0, 0, 0.08)',
                        borderRadius: 16,
                        padding: 20,
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 14,
                      }}
                    >
                      <div>
                        <span className="sd-chip indigo" style={{ marginBottom: 8 }}>
                          <Sparkles size={12} /> RoleFlip AI · Đổi vai đứng lớp cùng Fein
                        </span>
                        <p style={{ fontSize: '0.9rem', color: '#334155', maxWidth: '58ch' }}>
                          Thực hành giảng lại kiến thức bằng giọng nói/văn bản cho trợ lý Fein, soi bẫy lập luận sai
                          và nhận báo cáo đánh giá có dẫn chứng từng giây từ video.
                        </p>
                      </div>
                      <Link href={'/learn/' + comp.roleflipLessonId} className="sd-btn-primary">
                        Mở phòng học RoleFlip <ArrowRight size={15} />
                      </Link>
                    </div>
                  )}

                  {comp.type === 'problem' && comp.problem && (() => {
                    const p = comp.problem;
                    const sub = subByComp.get(comp.id);
                    return (
                      <div style={{ display: 'grid', gap: 12 }}>
                        <div style={{ fontSize: '0.95rem', lineHeight: 1.55 }} dangerouslySetInnerHTML={{ __html: p.promptHtml }} />

                        {p.kind === 'multiple_choice' && p.choices && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, minWidth: 0 }}>
                            {p.choices.map((ch, i) => (
                              <label
                                key={i}
                                style={{
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  gap: 10,
                                  padding: '10px 14px',
                                  border: '1px solid ' + (answers[comp.id] === i ? '#0b5ed7' : '#e2e8f0'),
                                  background: answers[comp.id] === i ? '#eff6ff' : '#fff',
                                  borderRadius: 10,
                                  cursor: 'pointer',
                                  minWidth: 0,
                                  maxWidth: '100%',
                                }}
                              >
                                <input
                                  type="radio"
                                  name={'prob-' + comp.id}
                                  checked={answers[comp.id] === i}
                                  onChange={() => setAnswers((a) => ({ ...a, [comp.id]: i }))}
                                  style={{ width: 17, height: 17, flexShrink: 0, marginTop: 3 }}
                                />
                                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{ch}</span>
                              </label>
                            ))}
                          </div>
                        )}

                        {p.kind === 'checkbox_halves' && p.choices && (
                          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, minWidth: 0 }}>
                            {p.choices.map((ch, i) => {
                              const arr = (answers[comp.id] as number[] | undefined) || [];
                              const checked = arr.includes(i);
                              return (
                                <label
                                  key={i}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: 10,
                                    padding: '10px 14px',
                                    border: '1px solid ' + (checked ? '#0b5ed7' : '#e2e8f0'),
                                    background: checked ? '#eff6ff' : '#fff',
                                    borderRadius: 10,
                                    cursor: 'pointer',
                                    minWidth: 0,
                                    maxWidth: '100%',
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setAnswers((a) => ({
                                        ...a,
                                        [comp.id]: checked ? arr.filter((x) => x !== i) : [...arr, i],
                                      }))
                                    }
                                    style={{ width: 17, height: 17, flexShrink: 0, marginTop: 3 }}
                                  />
                                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word', lineHeight: 1.45 }}>
                                    {ch}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {(p.kind === 'numerical' || p.kind === 'text_input') && (
                          <input
                            type="text"
                            value={String(answers[comp.id] ?? '')}
                            onChange={(e) => setAnswers((a) => ({ ...a, [comp.id]: e.target.value }))}
                            placeholder={p.kind === 'numerical' ? 'Nhập giá trị số...' : 'Nhập câu trả lời...'}
                            style={{
                              maxWidth: 340,
                              padding: '10px 12px',
                              border: '1px solid #cbd5e1',
                              borderRadius: 10,
                            }}
                          />
                        )}

                        {p.kind === 'dropdown' && p.dropdownOptions && (
                          <div style={{ display: 'grid', gap: 10 }}>
                            {p.dropdownOptions.map((dd, idx) => {
                              const arr = (answers[comp.id] as string[] | undefined) || [];
                              return (
                                <label key={idx} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <span style={{ minWidth: 160 }}>{dd.label}</span>
                                  <select
                                    value={arr[idx] || ''}
                                    onChange={(e) => {
                                      const next = [...arr];
                                      next[idx] = e.target.value;
                                      setAnswers((a) => ({ ...a, [comp.id]: next }));
                                    }}
                                    style={{ padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8 }}
                                  >
                                    <option value="">-- Chọn --</option>
                                    {dd.options.map((o) => (
                                      <option key={o} value={o}>
                                        {o}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="sd-btn-primary"
                            onClick={() => void submitProblem(comp.id, answers[comp.id])}
                          >
                            Nộp câu trả lời
                          </button>
                          {(viewAs === 'staff' || p.showAnswer === 'always') && (
                            <button
                              type="button"
                              className="sd-btn-outline"
                              onClick={() => setShowAnswers((s) => ({ ...s, [comp.id]: !s[comp.id] }))}
                            >
                              {showAnswers[comp.id] ? 'Ẩn lời giải' : 'Xem lời giải'}
                            </button>
                          )}
                          {viewAs === 'staff' && (
                            <button
                              type="button"
                              className="sd-btn-outline"
                              onClick={() => setDebugOpen((d) => ({ ...d, [comp.id]: !d[comp.id] }))}
                            >
                              Thông tin kỹ thuật
                            </button>
                          )}
                          {sub && (
                            <span className={'sd-chip ' + (sub.score >= sub.maxScore ? 'emerald' : 'amber')}>
                              Điểm: {sub.score}/{sub.maxScore} · Lần nộp: {sub.attempts}
                            </span>
                          )}
                        </div>

                        {(feedback[comp.id] || sub) && (
                          <div
                            role="status"
                            style={{
                              padding: '10px 14px',
                              borderRadius: 11,
                              background: sub && sub.score >= sub.maxScore ? '#ecfdf5' : '#eff6ff',
                              border: '1px solid ' + (sub && sub.score >= sub.maxScore ? '#a7f3d0' : '#bfdbfe'),
                              color: sub && sub.score >= sub.maxScore ? '#065f46' : '#0b3b66',
                              fontSize: '0.86rem',
                              fontWeight: 500,
                              whiteSpace: 'pre-line',
                            }}
                          >
                            <MathText text={feedback[comp.id] || `Đã ghi nhận bài làm · Điểm hiện tại: ${sub?.score}/${sub?.maxScore}`} />
                          </div>
                        )}

                        {showAnswers[comp.id] && p.explanation && (
                          <div style={{ padding: '10px 14px', borderRadius: 10, background: '#ecfdf5', color: '#065f46', fontSize: '0.86rem', whiteSpace: 'pre-line' }}>
                            <strong>Giải thích:</strong> <MathText text={p.explanation} />
                          </div>
                        )}

                        {debugOpen[comp.id] && (
                          <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 10, fontSize: '0.78rem', overflowX: 'auto' }}>
                            {`location_id: ${p.locationId}\nweight: ${p.weight}\nshow_answer: ${p.showAnswer}`}
                          </pre>
                        )}
                      </div>
                    );
                  })()}

                  {comp.type === 'coderunner' && comp.coderunner && (
                    <div style={{ display: 'grid', gap: 12 }}>
                      <div dangerouslySetInnerHTML={{ __html: comp.coderunner.prompt }} />
                      <div style={{ display: 'flex', gap: 8, fontSize: '0.8rem', color: '#475569' }}>
                        <span className="sd-chip">Ngôn ngữ: {comp.coderunner.language.toUpperCase()}</span>
                        <span className="sd-chip">Giới hạn: {comp.coderunner.timeLimitSeconds}s</span>
                        <span className="sd-chip">Điểm tối đa: {comp.coderunner.weight}</span>
                      </div>
                      <textarea
                        rows={5}
                        value={codeInputs[comp.id] ?? comp.coderunner.starterCode}
                        onChange={(e) => setCodeInputs((c) => ({ ...c, [comp.id]: e.target.value }))}
                        style={{
                          fontFamily: 'JetBrains Mono, monospace',
                          fontSize: '0.85rem',
                          padding: 12,
                          borderRadius: 10,
                          border: '1px solid #cbd5e1',
                          background: '#0f172a',
                          color: '#f8fafc',
                        }}
                      />
                      <div>
                        <button
                          type="button"
                          className="sd-btn-primary"
                          onClick={() => void submitCode(comp.id, comp.coderunner!.starterCode)}
                        >
                          <Terminal size={15} /> Chạy &amp; Chấm Test Cases
                        </button>
                      </div>
                      {codeResults[comp.id] && (
                        <div style={{ display: 'grid', gap: 6 }}>
                          {codeResults[comp.id].map((tr) => (
                            <div
                              key={tr.name}
                              style={{
                                padding: '8px 12px',
                                borderRadius: 9,
                                background: tr.passed ? '#ecfdf5' : '#fef2f2',
                                border: '1px solid ' + (tr.passed ? '#a7f3d0' : '#fecaca'),
                                fontSize: '0.83rem',
                              }}
                            >
                              <strong>{tr.name}:</strong> {tr.passed ? 'PASS' : 'FAIL'} · Input: <code>{tr.input}</code> → Output: <code>{tr.actual}</code>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {comp.type === 'ora' && comp.ora && (
                    <div style={{ display: 'grid', gap: 12 }}>
                      <div dangerouslySetInnerHTML={{ __html: comp.ora.prompt }} />
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {[
                          '1. Soạn & Nộp bài',
                          '2. Đối chiếu Rubric',
                          '3. Đánh giá chéo',
                          '4. Tự đánh giá',
                          '5. Giảng viên duyệt',
                        ].map((st, sIdx) => {
                          const cur = oraStepIdx[comp.id] ?? 0;
                          return (
                            <button
                              key={st}
                              type="button"
                              onClick={() => setOraStepIdx((m) => ({ ...m, [comp.id]: sIdx }))}
                              className={'sd-chip ' + (cur === sIdx ? 'indigo' : '')}
                              style={{
                                cursor: 'pointer',
                                fontWeight: cur === sIdx ? 700 : 500,
                                border: cur === sIdx ? '1.5px solid #1267d6' : '1px solid #cbd5e1',
                              }}
                            >
                              {st}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                        <label className="sd-btn-outline" style={{ cursor: 'pointer' }}>
                          <FileText size={14} /> Đính kèm tệp (.tex, .txt, .md)
                          <input
                            type="file"
                            accept=".tex,.txt,.md"
                            hidden
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              void f.text().then((content) => {
                                setOraTexts((o) => ({
                                  ...o,
                                  [comp.id]: (o[comp.id] ? o[comp.id] + '\n\n' : '') + `% Tệp: ${f.name}\n` + content,
                                }));
                              });
                            }}
                          />
                        </label>
                        <small style={{ color: '#64748b' }}>Tệp tải lên sẽ được chèn thẳng vào khung bài nộp bên dưới.</small>
                      </div>
                      <textarea
                        rows={4}
                        value={oraTexts[comp.id] || ''}
                        onChange={(e) => setOraTexts((o) => ({ ...o, [comp.id]: e.target.value }))}
                        placeholder="Dán mã LaTeX hoặc nội dung tự luận của bạn..."
                        style={{ padding: 12, borderRadius: 10, border: '1px solid #cbd5e1' }}
                      />
                      <button type="button" className="sd-btn-primary" style={{ width: 'fit-content' }} onClick={() => void submitORA(comp.id)}>
                        <Send size={14} /> Nộp bài tự luận
                      </button>
                      {feedback[comp.id] && (
                        <div style={{ padding: '9px 12px', borderRadius: 10, background: '#ecfdf5', color: '#065f46', fontSize: '0.85rem' }}>
                          {feedback[comp.id]}
                        </div>
                      )}
                    </div>
                  )}

                  {comp.type === 'quiz_navigation' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {activeUnit.components
                        .filter((c) => c.type === 'problem')
                        .map((c, idx) => {
                          const answered = subByComp.has(c.id);
                          return (
                            <span
                              key={c.id}
                              className={'sd-chip ' + (answered ? 'emerald' : 'amber')}
                              style={{ padding: '6px 12px' }}
                            >
                              Câu {idx + 1}: {answered ? 'Đã nộp' : 'Chưa nộp'}
                            </span>
                          );
                        })}
                    </div>
                  )}

                  {comp.type === 'exam_result' && (
                    <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 12, padding: 16 }}>
                      <strong>Biên nhận kết quả bài thi</strong>
                      <p style={{ marginTop: 6, fontSize: '0.88rem', color: '#475569' }}>
                        Học viên: <b>{studentDisplayLabel}</b> · Điểm tổng hợp hiện tại: <b>{progress.overallPercent}%</b> · Trạng thái:{' '}
                        <b>{progress.passed ? 'ĐẠT' : 'ĐANG HỌC'}</b>
                      </p>
                    </div>
                  )}

                  {comp.type === 'zoom_lti' && comp.zoomLti && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <div>
                        <p style={{ fontWeight: 650 }}>{comp.zoomLti.scheduleNote}</p>
                        <small style={{ color: '#475569' }}>Giảng viên chủ trì: {comp.zoomLti.instructorEmail}</small>
                      </div>
                      <Link href="?tab=discussion" onClick={(e) => { e.preventDefault(); setTab('discussion'); }} className="sd-btn-outline">
                        Đặt câu hỏi trước buổi học
                      </Link>
                    </div>
                  )}
                </div>
              ))}

              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  {prevFlat && (
                    <button
                      type="button"
                      className="sd-btn-outline"
                      onClick={() => openSubsection(prevFlat.subId, prevFlat.unitIdx)}
                    >
                      <ArrowLeft size={14} /> {prevFlat.unit.title}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={enrollment?.completedUnitIds.includes(activeUnit.id) ? 'sd-btn-outline' : 'sd-btn-primary'}
                    onClick={() => void markUnitComplete(activeUnit.id)}
                  >
                    <CheckCircle2 size={15} />{' '}
                    {enrollment?.completedUnitIds.includes(activeUnit.id)
                      ? 'Đã hoàn thành bài học này'
                      : 'Đánh dấu hoàn thành bài'}
                  </button>
                  {nextFlat && (
                    <button
                      type="button"
                      className="sd-btn-primary"
                      onClick={() => openSubsection(nextFlat.subId, nextFlat.unitIdx)}
                    >
                      Bài tiếp theo <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 24 }}>
              Chưa có Unit nào được xuất bản trong mục này.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROGRESS */}
      {tab === 'progress' && (
        <div style={{ display: 'grid', gap: 18 }}>
          {course.gradingPolicy.disableProgressGraph && viewAs !== 'staff' ? (
            <div className="sd-chip amber">Biểu đồ tiến độ đang tạm ẩn trong thời gian thi (Disable Progress Graph).</div>
          ) : (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 22 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
                <div>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0b3b66' }}>
                    Tiến độ học tập · {studentDisplayLabel}
                  </h2>
                  <p style={{ fontSize: '0.86rem', color: '#475569' }}>
                    Chế độ ghi danh: <b>{trackLabelVi(enrollment?.track)}</b> · Ngưỡng đạt chứng chỉ:{' '}
                    <b>{Math.round(course.gradingPolicy.passCutoff * 100)}%</b>
                  </p>
                </div>
                <span className={'sd-chip ' + (progress.passed ? 'emerald' : 'amber')} style={{ fontSize: '0.92rem' }}>
                  Tổng điểm: {progress.overallPercent}% ({progress.passed ? 'ĐẠT' : 'Đang học'})
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                {progress.categoryBreakdown.map((cat) => (
                  <div key={cat.id} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                      <strong>{cat.name}</strong>
                      <span>{cat.weight}% trọng số</span>
                    </div>
                    <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#0b3b66', margin: '6px 0' }}>
                      {cat.averagePercent}%
                    </div>
                    {cat.dropCount > 0 && cat.itemCount > cat.dropCount && (
                      <small style={{ color: '#475569' }}>Bỏ {cat.dropCount} bài điểm thấp nhất</small>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 22, display: 'grid', gap: 10 }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700 }}>Chi tiết theo từng chương</h3>
            {progress.sectionDetails.map((sec) => (
              <div key={sec.id} style={{ borderTop: '1px solid #e2e8f0', paddingTop: 10 }}>
                <strong style={{ fontSize: '0.92rem', color: '#0b3b66' }}>{sec.title}</strong>
                <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
                  {sec.subsections.map((sub) => {
                    const rawSub = allSubsections.find((x) => x.id === sub.id);
                    const hasRoleFlip = rawSub?.units.some((u) => u.components.some((c) => c.type === 'roleflip'));
                    return (
                      <div key={sub.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.84rem', color: '#475569' }}>
                        <span>{sub.title}</span>
                        <strong>
                          {sub.possible > 0
                            ? `${sub.earned}/${sub.possible} điểm`
                            : hasRoleFlip
                              ? 'Đánh giá qua Báo cáo Fein AI'
                              : 'Tài liệu đọc'}
                        </strong>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: DISCUSSION */}
      {tab === 'discussion' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <form
            onSubmit={createDiscussion}
            style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 20, display: 'grid', gap: 10 }}
          >
            <h3 style={{ fontSize: '1.05rem', fontWeight: 750, color: '#003366' }}>Tạo chủ đề thảo luận mới</h3>
            {discError && <div style={{ color: '#e11d48', fontSize: '0.85rem' }}>{discError}</div>}
            <input
              value={postTitle}
              onChange={(e) => setPostTitle(e.target.value)}
              placeholder="Tiêu đề câu hỏi hoặc chủ đề..."
              style={{ padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10 }}
              required
            />
            <textarea
              rows={3}
              value={postBody}
              onChange={(e) => setPostBody(e.target.value)}
              placeholder="Nội dung chi tiết..."
              style={{ padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10 }}
              required
            />
            <button type="submit" className="sd-btn-primary" style={{ width: 'fit-content' }}>
              <Send size={14} /> Đăng chủ đề
            </button>
          </form>

          {discussions.map((post) => (
            <article
              key={post.id}
              style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 20, display: 'grid', gap: 10 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: '1.02rem', color: '#003366' }}>{post.title}</strong>
                {post.pinned && <span className="sd-chip indigo">Đã ghim</span>}
              </div>
              <small style={{ color: '#64748b' }}>
                {post.authorName} · {new Date(post.createdAt).toLocaleString('vi-VN')}
              </small>
              <p style={{ fontSize: '0.9rem', lineHeight: 1.55 }}>{post.body}</p>

              {post.replies.map((rep) => (
                <div
                  key={rep.id}
                  style={{
                    marginLeft: 18,
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: rep.authorRole === 'staff' ? '#eff6ff' : '#f8fafc',
                    borderLeft: '3px solid ' + (rep.authorRole === 'staff' ? '#003366' : '#cbd5e1'),
                    fontSize: '0.86rem',
                  }}
                >
                  <strong>{rep.authorName}</strong>
                  <p style={{ marginTop: 4 }}>{rep.body}</p>
                </div>
              ))}

              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input
                  value={replyDrafts[post.id] || ''}
                  onChange={(e) => setReplyDrafts((r) => ({ ...r, [post.id]: e.target.value }))}
                  placeholder="Viết phản hồi..."
                  style={{ flex: 1, padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 9 }}
                />
                <button type="button" className="sd-btn-outline" onClick={() => void sendReply(post.id)}>
                  Trả lời
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* TAB 5: TEXTBOOKS, SLIDES & BOOKMARKS */}
      {tab === 'textbooks' && (() => {
        const bookmarkedItems = flatCourseUnits.filter((it) =>
          enrollment?.bookmarkedUnitIds.includes(it.unit.id),
        );
        const roleflipItems = flatCourseUnits.flatMap((it) =>
          it.unit.components
            .filter((c) => c.type === 'roleflip' && c.roleflipLessonId)
            .map((c) => ({ unitTitle: it.unit.title, compTitle: c.title, lessonId: c.roleflipLessonId! })),
        );
        return (
          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 24, display: 'grid', gap: 18 }}>
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#0b3b66' }}>Tài liệu học tập &amp; Bài đã đánh dấu</h2>

            {bookmarkedItems.length > 0 && (
              <div style={{ display: 'grid', gap: 8 }}>
                <strong>Bài học bạn đã đánh dấu ({bookmarkedItems.length})</strong>
                <div style={{ display: 'grid', gap: 8 }}>
                  {bookmarkedItems.map((it) => (
                    <button
                      key={it.unit.id}
                      type="button"
                      className="sd-btn-outline"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                      onClick={() => openSubsection(it.subId, it.unitIdx)}
                    >
                      <span>★ {it.unit.title}</span>
                      <span style={{ color: '#1267d6' }}>Mở bài →</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {course.textbooks.map((tb) => (
              <div key={tb.id}>
                <strong>{tb.title}</strong>
                <ul style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                  {tb.chapters.map((ch) => (
                    <li key={ch.url + ch.title}>
                      <a href={ch.url} target="_blank" rel="noreferrer" style={{ color: '#1267d6', textDecoration: 'underline' }}>
                        {ch.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {course.handoutsHtml && course.textbooks.length === 0 && (
              <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }} dangerouslySetInnerHTML={{ __html: course.handoutsHtml }} />
            )}

            {roleflipItems.length > 0 && (
              <div style={{ borderTop: course.textbooks.length ? '1px solid #e2e8f0' : undefined, paddingTop: course.textbooks.length ? 14 : 0, display: 'grid', gap: 8 }}>
                <strong>Danh sách Bài giảng Bảng trắng Tương tác cùng Fein ({roleflipItems.length})</strong>
                <div style={{ display: 'grid', gap: 8 }}>
                  {roleflipItems.map((rf) => (
                    <Link
                      key={rf.lessonId}
                      href={`/learn/${encodeURIComponent(rf.lessonId)}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '10px 14px',
                        borderRadius: 12,
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        fontSize: '0.88rem',
                        fontWeight: 600,
                        color: '#0b3b66',
                      }}
                    >
                      <span>{rf.unitTitle} — {rf.compTitle}</span>
                      <span style={{ color: '#1267d6' }}>Học ngay →</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {course.textbooks.length === 0 && !course.handoutsHtml && roleflipItems.length === 0 && bookmarkedItems.length === 0 && (
              <p style={{ color: '#64748b', fontSize: '0.9rem' }}>
                Tài liệu tham khảo và slide đang được cập nhật cho học phần này. Bạn có thể đánh dấu các bài quan trọng trong tab Bài học để truy cập nhanh tại đây.
              </p>
            )}
          </div>
        );
      })()}

      {/* TAB 6: CERTIFICATE */}
      {tab === 'cert' && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 28, textAlign: 'center', display: 'grid', gap: 12, justifyItems: 'center' }}>
          <Award size={44} color="#0b3b66" />
          <h2 style={{ fontSize: '1.35rem', fontWeight: 700, color: '#0b3b66' }}>
            {course.advancedSettings.certificateNameLong || course.title}
          </h2>
          <p style={{ color: '#475569', maxWidth: '56ch' }}>
            Chế độ ghi danh hiện tại: <b>{trackLabelVi(enrollment?.track)}</b> · Điểm đạt yêu cầu:{' '}
            <b>{Math.round(course.gradingPolicy.passCutoff * 100)}%</b> · Điểm hiện tại của bạn: <b>{progress.overallPercent}%</b>
          </p>
          {enrollment?.certificateIssuedAt ? (
            <div
              style={{
                border: '2px solid #003366',
                borderRadius: 16,
                padding: '22px 32px',
                background: 'linear-gradient(135deg, #f8fafc, #eff6ff)',
                marginTop: 10,
              }}
            >
              <span className="sd-chip emerald">CHỨNG CHỈ ĐÃ CẤP</span>
              <h3 style={{ marginTop: 10, fontSize: '1.25rem' }}>{enrollment.studentName}</h3>
              <p style={{ marginTop: 4, color: '#475569' }}>
                Đã hoàn thành khoá học <b>{course.title}</b> ({course.org})
              </p>
              <small style={{ display: 'block', marginTop: 8, color: '#64748b' }}>
                Ngày cấp: {new Date(enrollment.certificateIssuedAt).toLocaleDateString('vi-VN')}
              </small>
            </div>
          ) : (
            <p style={{ fontSize: '0.86rem', color: '#64748b' }}>
              Chứng chỉ sẽ được cấp tự động khi kết thúc khoá học hoặc do Giảng viên cấp trực tiếp trong Instructor Console.
            </p>
          )}
        </div>
      )}
    </main>
  );
}
