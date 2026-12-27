'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { CodeExercise, EssayExercise, ProblemExercise, type ExerciseNotice } from '@/components/lms/CourseExercises';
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
  Eye,
  FileText,
  Flag,
  Lock,
  MessageSquare,
  Play,
  Presentation,
  Send,
  Sparkles,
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
} from '@/lib/lms-types';
import { examDeadline, hasAnswer, isPastDue, missingPrerequisite } from '@/lib/lms-grading';
import { gradingName } from '@/lib/grading-names';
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

function dateVi(date: string | undefined): string {
  return date && Number.isFinite(Date.parse(date))
    ? new Date(date).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : '';
}

async function post<T>(url: string, payload: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('Mất kết nối tới máy chủ. Hãy kiểm tra mạng rồi thử lại.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Không thể hoàn tất yêu cầu. Hãy thử lại.');
  return data as T;
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Không thể hoàn tất. Hãy thử lại.');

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
  coderunner: 'Bài lập trình',
  ora: 'Bài tự luận',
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
  studentName,
  serverNow,
}: {
  course: LMSCourse;
  initialEnrollment: LMSEnrollment | null;
  initialProgress: ProgressSummary;
  initialAttempts: TimedExamAttempt[];
  initialDiscussions: DiscussionPost[];
  isTeacher: boolean;
  studentName: string;
  serverNow: number;
}) {
  const api = '/api/lms/courses/' + encodeURIComponent(course.id);
  const [tab, setTab] = useState<'course' | 'player' | 'progress' | 'discussion' | 'textbooks' | 'cert'>('course');
  const [viewAs, setViewAs] = useState<'learner' | 'staff'>(isTeacher ? 'staff' : 'learner');
  const [enrollment, setEnrollment] = useState<LMSEnrollment | null>(initialEnrollment);
  const [progress, setProgress] = useState<ProgressSummary>(initialProgress);
  const [attempts, setAttempts] = useState<TimedExamAttempt[]>(initialAttempts);
  const [discussions, setDiscussions] = useState<DiscussionPost[]>(initialDiscussions);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(course.sections.map((s, i) => [s.id, i <= 1])),
  );
  const [dismissedUpdate, setDismissedUpdate] = useState(false);

  // An exam sends its questions only after the clock has started.
  const [openedExams, setOpenedExams] = useState<Record<string, CourseSubsection>>({});
  const staffView = viewAs === 'staff';
  const sections = course.sections
    .filter((s) => staffView || !s.hideFromLearners)
    .map((s) => ({
      ...s,
      subsections: s.subsections
        .filter((sub) => staffView || !sub.hideFromLearners)
        .map((sub) => openedExams[sub.id] || sub),
    }));
  const allSubsections = sections.flatMap((s) => s.subsections);
  const unitsOf = (sub: CourseSubsection) => sub.units.filter((u) => staffView || (u.published && !u.hideFromLearners));

  // Answers already handed in are shown again after a reload.
  const [answers, setAnswers] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(initialProgress.submissions.map((s) => [s.componentId, s.answer])),
  );
  const [notices, setNotices] = useState<Record<string, ExerciseNotice>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [pageError, setPageError] = useState('');

  const subByComp = new Map(progress.submissions.map((s) => [s.componentId, s]));
  const completedUnitIds = enrollment?.completedUnitIds || [];
  const ratios = new Map(
    progress.sectionDetails.flatMap((s) => s.subsections.map((x) => [x.id, x.possible > 0 ? x.earned / x.possible : null] as const)),
  );
  function requiredBefore(sub: CourseSubsection): CourseSubsection | null {
    if (staffView) return null;
    return missingPrerequisite(course, sub, {
      attempts,
      completedUnitIds,
      ratioOf: (id) => ratios.get(id) ?? null,
    });
  }

  // One list of every open unit, so Trước and Tiếp continue across chapters.
  const flatCourseUnits: { sub: CourseSubsection; unit: CourseUnit }[] = allSubsections
    .filter((sub) => !requiredBefore(sub))
    .flatMap((sub) => unitsOf(sub).map((unit) => ({ sub, unit })));
  const firstOpen = flatCourseUnits.find((it) => !completedUnitIds.includes(it.unit.id)) || flatCourseUnits[0];
  const [activeUnitId, setActiveUnitId] = useState(firstOpen?.unit.id || '');
  const active = flatCourseUnits.find((it) => it.unit.id === activeUnitId) || firstOpen;
  const activeSub = active?.sub;
  const activeUnit = active?.unit;
  const visibleUnits = activeSub ? unitsOf(activeSub) : [];

  // Exam countdown. The deadline belongs to the server's clock, not to the one on this device.
  const activeAttempt = attempts.find((a) => a.subsectionId === activeSub?.id);
  const deadline = activeSub ? examDeadline(activeSub, activeAttempt) : null;
  const clockOffset = useRef(0);
  useEffect(() => {
    clockOffset.current = serverNow - Date.now();
  }, [serverNow]);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  useEffect(() => {
    if (deadline === null) {
      setSecondsLeft(null);
      return;
    }
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now() - clockOffset.current) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const examFinishing = useRef(false);
  useEffect(() => {
    if (secondsLeft !== 0 || !activeSub || activeAttempt?.status !== 'in_progress') return;
    void finishTimedExam(activeSub);
    // Runs when the clock reaches zero; `finishTimedExam` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft === 0]);
  const examOver = !staffView && Boolean(activeSub?.timedExamMinutes) && ['submitted', 'timed_out'].includes(activeAttempt?.status || '');
  const examWaiting = !staffView && Boolean(activeSub?.timedExamMinutes) && (!activeAttempt || activeAttempt.status === 'reset');
  const pastDue = !staffView && Boolean(activeSub && isPastDue(course, activeSub, enrollment));

  // Discussion composer
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [discError, setDiscError] = useState('');
  const [asking, setAsking] = useState(false);

  const topRef = useRef<HTMLDivElement>(null);
  function openUnit(unitId: string | undefined) {
    if (!unitId) return;
    setActiveUnitId(unitId);
    setTab('player');
    // The next lesson starts at its beginning, not where the last one was left.
    topRef.current?.scrollIntoView({ block: 'start' });
  }

  async function run(key: string, action: () => Promise<void>, onError: (message: string) => void = setPageError) {
    if (busy) return;
    setBusy(key);
    setPageError('');
    try {
      await action();
    } catch (error) {
      onError(messageOf(error));
    } finally {
      setBusy(null);
    }
  }

  const updateUnit = (action: 'bookmark' | 'complete_unit', unitId: string) =>
    run(action, async () => {
      const data = await post<{ enrollment: LMSEnrollment }>(api + '/enroll', { action, unitId });
      setEnrollment(data.enrollment);
    });

  type Graded = { submission: ProblemSubmissionRecord; result?: { correct: boolean; message: string }; progress: ProgressSummary };
  async function sendAnswer(compId: string, payload: Record<string, unknown>) {
    const data = await post<Graded>(api + '/submit', { ...payload, componentId: compId });
    setProgress(data.progress);
    setNotices((all) => {
      const next = { ...all };
      if (data.result) next[compId] = { tone: data.result.correct ? 'good' : 'info', text: data.result.message };
      else delete next[compId];
      return next;
    });
  }
  const setNotice = (compId: string, text: string) =>
    setNotices((all) => ({ ...all, [compId]: { tone: 'error', text } }));
  const submitAnswer = (compId: string, payload: Record<string, unknown>) =>
    run(compId, () => sendAnswer(compId, payload), (text) => setNotice(compId, text));

  const keepAttempt = (attempt: TimedExamAttempt) =>
    setAttempts((prev) => [...prev.filter((a) => a.subsectionId !== attempt.subsectionId), attempt]);

  const startTimedExam = (sub: CourseSubsection) =>
    run('exam', async () => {
      const data = await post<{ attempt: TimedExamAttempt; subsection: CourseSubsection }>(api + '/submit', {
        action: 'timed_exam_start',
        subsectionId: sub.id,
      });
      setOpenedExams((all) => ({ ...all, [sub.id]: data.subsection }));
      keepAttempt(data.attempt);
    });

  /** Answers chosen but not handed in yet. They are sent before the exam closes. */
  function pendingAnswers(sub: CourseSubsection) {
    return sub.units
      .flatMap((u) => u.components)
      .flatMap((c): Array<{ id: string; payload: Record<string, unknown> }> => {
        const answer = answers[c.id];
        const sent = subByComp.get(c.id);
        if (sent && JSON.stringify(sent.answer) === JSON.stringify(answer)) return [];
        if (c.problem) {
          const noTriesLeft = c.problem.maxAttempts !== null && (sent?.attempts || 0) >= c.problem.maxAttempts;
          return hasAnswer(c.problem, answer) && !noTriesLeft ? [{ id: c.id, payload: { action: 'problem', answer } }] : [];
        }
        if (typeof answer !== 'string' || !answer.trim()) return [];
        if (c.coderunner) return [{ id: c.id, payload: { action: 'coderunner', code: answer } }];
        return c.ora ? [{ id: c.id, payload: { action: 'ora', responseText: answer } }] : [];
      });
  }

  async function finishTimedExam(sub: CourseSubsection) {
    if (examFinishing.current) return;
    examFinishing.current = true;
    setBusy('exam');
    setPageError('');
    try {
      for (const pending of pendingAnswers(sub)) {
        try {
          await sendAnswer(pending.id, pending.payload);
        } catch (error) {
          setNotice(pending.id, messageOf(error));
        }
      }
      const data = await post<{ attempt: TimedExamAttempt; progress: ProgressSummary }>(api + '/submit', {
        action: 'timed_exam_finish',
        subsectionId: sub.id,
      });
      keepAttempt(data.attempt);
      setProgress(data.progress);
    } catch (error) {
      setPageError(messageOf(error));
    } finally {
      examFinishing.current = false;
      setBusy(null);
    }
  }

  function confirmFinishExam(sub: CourseSubsection) {
    const pending = new Set(pendingAnswers(sub).map((p) => p.id));
    const blank = sub.units
      .flatMap((u) => u.components)
      .filter((c) => (c.problem || c.coderunner || c.ora) && !subByComp.has(c.id) && !pending.has(c.id)).length;
    const warning = blank ? `Còn ${blank} câu chưa trả lời. ` : '';
    if (window.confirm(`${warning}Nộp bài thi? Sau khi nộp, bạn không thể sửa câu trả lời.`)) void finishTimedExam(sub);
  }

  const createDiscussion = (e: React.FormEvent) => {
    e.preventDefault();
    setDiscError('');
    void run(
      'post',
      async () => {
        const data = await post<{ post: DiscussionPost }>(api + '/discussions', { title: postTitle, body: postBody });
        setDiscussions((d) => [data.post, ...d]);
        setPostTitle('');
        setPostBody('');
        setAsking(false);
      },
      setDiscError,
    );
  };

  function sendReply(postId: string) {
    const text = (replyDrafts[postId] || '').trim();
    if (!text) return;
    setDiscError('');
    void run(
      'reply-' + postId,
      async () => {
        const data = await post<{ post: DiscussionPost }>(api + '/discussions', { action: 'reply', postId, body: text });
        setDiscussions((prev) => prev.map((p) => (p.id === postId ? data.post : p)));
        setReplyDrafts((r) => ({ ...r, [postId]: '' }));
      },
      setDiscError,
    );
  }

  const currentFlatIdx = flatCourseUnits.findIndex((item) => item.unit.id === activeUnit?.id);
  const prevFlat = currentFlatIdx > 0 ? flatCourseUnits[currentFlatIdx - 1] : null;
  const nextFlat = currentFlatIdx >= 0 ? flatCourseUnits[currentFlatIdx + 1] || null : null;
  const studentDisplayLabel = enrollment?.studentName || studentName;

  return (
    <main className="sd-container sd-courseware" ref={topRef}>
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
                <span style={{ whiteSpace: 'nowrap' }}>Chế độ xem:</span>
                <select
                  className="pointer-coarse:min-h-11"
                  aria-label="Chế độ xem khoá học"
                  value={viewAs}
                  onChange={(e) => setViewAs(e.target.value as 'learner' | 'staff')}
                  style={{ border: 0, fontWeight: 600, color: '#0071e3', background: 'transparent' }}
                >
                  <option value="staff">Giảng viên</option>
                  <option value="learner">Học viên</option>
                </select>
              </div>
              <Link href={'/teacher/studio?courseId=' + encodeURIComponent(course.id)} className="sd-btn-outline">
                <Presentation size={14} /> Soạn khoá học
              </Link>
              <Link href={'/teacher/instructor?courseId=' + encodeURIComponent(course.id)} className="sd-btn-primary">
                Quản lý lớp &amp; thi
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

      {pageError && (
        <p role="alert" className="sd-page-error">
          {pageError}
        </p>
      )}

      {/* TAB 1: COURSE OUTLINE */}
      {tab === 'course' && (
        <div className="sd-courseware-layout">
          <div style={{ display: 'grid', gap: 16 }}>
            {!dismissedUpdate && course.updates.map((update, i) => (
              <div
                key={update.id}
                style={{
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  borderRadius: 16,
                  padding: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                  <strong style={{ color: '#003366' }}>{update.title}</strong>
                  {i === 0 && (
                    <button
                      type="button"
                      className="sd-btn-outline sd-nowrap"
                      style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                      onClick={() => setDismissedUpdate(true)}
                    >
                      Ẩn thông báo
                    </button>
                  )}
                </div>
                <div
                  className="sd-rich-text"
                  style={{ fontSize: '0.88rem', color: '#1e293b', lineHeight: 1.6 }}
                  dangerouslySetInnerHTML={{ __html: update.html }}
                />
              </div>
            ))}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>Cấu trúc chương trình học</h2>
              <button
                type="button"
                className="sd-btn-outline sd-nowrap"
                onClick={() => {
                  const allOpen = sections.every((s) => openSections[s.id]);
                  setOpenSections(Object.fromEntries(sections.map((s) => [s.id, !allOpen])));
                }}
              >
                {sections.every((s) => openSections[s.id]) ? 'Thu gọn tất cả' : 'Mở rộng tất cả'}
              </button>
            </div>

            {sections.map((sec) => {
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
                      aria-expanded={isOpen}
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
                        {sec.subsections.map((sub) => {
                            const required = requiredBefore(sub);
                            const locked = Boolean(required);
                            const units = unitsOf(sub);
                            const done = units.length > 0 && units.every((u) => completedUnitIds.includes(u.id));
                            const due = course.pacing === 'instructor' ? enrollment?.dueExtensions?.[sub.id]?.newDueDate || sub.dueDate : undefined;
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
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 650, fontSize: '0.92rem', color: '#0f172a' }}>
                                    {locked && <Lock size={13} style={{ marginRight: 6, verticalAlign: '-1px' }} />}
                                    {done && <CheckCircle2 size={14} color="#15803d" aria-label="Đã hoàn thành" style={{ marginRight: 6, verticalAlign: '-2px' }} />}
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
                                    {sub.timedExamMinutes ? (
                                      <span className="sd-chip amber">
                                        <Clock3 size={11} /> Thi tính giờ {sub.timedExamMinutes} phút
                                      </span>
                                    ) : null}
                                    {due && <span className="sd-chip amber">Hạn nộp {dateVi(due)}</span>}
                                    <span style={{ fontSize: '0.78rem', color: '#52637a' }}>
                                      {required
                                        ? `Mở khi bạn hoàn thành «${required.title}»`
                                        : units.length
                                          ? `${units.length} bài học`
                                          : 'Chưa có nội dung'}
                                    </span>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="sd-btn-primary sd-nowrap"
                                  disabled={locked || !units.length}
                                  onClick={() => openUnit(units[0]?.id)}
                                >
                                  {locked ? 'Đang khoá' : 'Mở bài'}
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
                disabled={!activeUnit}
                onClick={() => openUnit(activeUnit?.id)}
              >
                <Play size={15} fill="currentColor" /> {completedUnitIds.length ? 'Học tiếp' : 'Bắt đầu học'}
              </button>
              {activeUnit && (
                <p style={{ marginTop: 8, fontSize: '0.82rem', color: '#52637a' }}>{activeUnit.title}</p>
              )}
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
                  disabled={!course.updates.length || !dismissedUpdate}
                  onClick={() => setDismissedUpdate(false)}
                >
                  <FileText size={14} /> Hiện thông báo môn học ({course.updates.length})
                </button>
              </div>
            </div>

            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18, fontSize: '0.84rem' }}>
              <strong style={{ color: '#003366', display: 'block', marginBottom: 8 }}>Mốc thời gian</strong>
              <p style={{ color: '#475569' }}>
                Bắt đầu: <b>{dateVi(course.startDate) || 'Đang cập nhật'}</b>
              </p>
              {dateVi(course.endDate) && (
                <p style={{ color: '#475569', marginTop: 4 }}>
                  Kết thúc: <b>{dateVi(course.endDate)}</b>
                </p>
              )}
              <p style={{ color: '#475569', marginTop: 4 }}>
                Lịch trình: <b>{course.pacing === 'self' ? 'Tự học linh hoạt' : 'Có giảng viên hướng dẫn'}</b>
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* TAB 2: SEQUENCE PLAYER */}
      {tab === 'player' && !activeSub && (
        <p style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 24, color: '#52637a' }}>
          Khoá học chưa có bài nào mở cho bạn.
        </p>
      )}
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
              {visibleUnits.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  aria-current={u.id === activeUnit?.id ? 'true' : undefined}
                  onClick={() => setActiveUnitId(u.id)}
                  style={{
                    padding: '8px 13px',
                    borderRadius: 10,
                    border: '1px solid ' + (u.id === activeUnit?.id ? '#0b5ed7' : 'rgba(0,0,0,0.1)'),
                    background: u.id === activeUnit?.id ? '#0b5ed7' : '#f5f5f7',
                    color: u.id === activeUnit?.id ? '#fff' : '#1d1d1f',
                    textAlign: 'left',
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
                    disabled={busy === 'bookmark'}
                    onClick={() => void updateUnit('bookmark', activeUnit.id)}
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
                onClick={() => openUnit(prevFlat?.unit.id)}
              >
                <ArrowLeft size={14} /> Bài trước
              </button>
              <button
                type="button"
                className="sd-btn-outline"
                disabled={!nextFlat}
                onClick={() => openUnit(nextFlat?.unit.id)}
              >
                Bài tiếp <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {/* Timed Exam Banner if applicable */}
          {pastDue && (
            <p role="status" className="sd-page-error">
              Bài này đã hết hạn nộp. Bạn vẫn xem được nội dung nhưng không nộp được câu trả lời.
            </p>
          )}
          {activeSub.timedExamMinutes ? (
            <div
              className="sd-exam-bar"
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
                  {examWaiting && '. Câu hỏi sẽ hiện khi bạn bấm bắt đầu và đồng hồ không thể dừng lại.'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                {secondsLeft !== null && (
                  <span className="sd-chip amber" role="timer" style={{ fontSize: '0.9rem', fontVariantNumeric: 'tabular-nums' }}>
                    <Clock3 size={14} /> Còn lại: {stamp(secondsLeft)}
                  </span>
                )}
                {!activeAttempt || activeAttempt.status === 'reset' ? (
                  <button
                    type="button"
                    className="sd-btn-cta"
                    disabled={busy === 'exam'}
                    onClick={() => void startTimedExam(activeSub)}
                  >
                    {busy === 'exam' ? 'Đang mở đề…' : 'Bắt đầu tính giờ làm bài'}
                  </button>
                ) : activeAttempt.status === 'in_progress' ? (
                  <button
                    type="button"
                    className="sd-btn-cta"
                    disabled={busy === 'exam'}
                    onClick={() => confirmFinishExam(activeSub)}
                  >
                    {busy === 'exam' ? 'Đang nộp bài…' : 'Kết thúc và nộp bài thi'}
                  </button>
                ) : (
                  <span className="sd-chip emerald">
                    {activeAttempt.status === 'timed_out' ? 'Đã hết giờ làm bài' : 'Đã nộp bài thi'}
                  </span>
                )}
              </div>
            </div>
          ) : null}

          {/* Unit Components */}
          {activeUnit ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 18 }}>
              {activeUnit.components.map((comp) => (
                <div
                  key={comp.id}
                  id={'bai-' + comp.id}
                  className="sd-unit-card"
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
                    <div className="sd-rich-text" style={{ lineHeight: 1.65 }} dangerouslySetInnerHTML={{ __html: comp.html }} />
                  )}

                  {comp.type === 'video' && comp.url && (
                    <video src={comp.url} controls playsInline preload="metadata" style={{ width: '100%', borderRadius: 12 }} />
                  )}
                  {comp.type === 'audio' && comp.url && <audio src={comp.url} controls preload="metadata" style={{ width: '100%' }} />}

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
                      <Link href={'/learn/' + encodeURIComponent(comp.roleflipLessonId)} className="sd-btn-primary">
                        Mở phòng học RoleFlip <ArrowRight size={15} />
                      </Link>
                    </div>
                  )}

                  {comp.type === 'problem' && comp.problem && (
                    <ProblemExercise
                      problem={comp.problem}
                      answer={answers[comp.id]}
                      onAnswer={(answer) => setAnswers((a) => ({ ...a, [comp.id]: answer }))}
                      onSubmit={() => void submitAnswer(comp.id, { action: 'problem', answer: answers[comp.id] })}
                      staffView={staffView}
                      submission={subByComp.get(comp.id)}
                      notice={notices[comp.id]}
                      busy={busy === comp.id || busy === 'exam'}
                      closed={examOver || pastDue}
                    />
                  )}

                  {comp.type === 'coderunner' && comp.coderunner && (() => {
                    const code = String(answers[comp.id] ?? comp.coderunner.starterCode);
                    return (
                      <CodeExercise
                        exercise={comp.coderunner}
                        code={code}
                        onCode={(next) => setAnswers((a) => ({ ...a, [comp.id]: next }))}
                        onSubmit={() => void submitAnswer(comp.id, { action: 'coderunner', code })}
                        submission={subByComp.get(comp.id)}
                        notice={notices[comp.id]}
                        busy={busy === comp.id || busy === 'exam'}
                        closed={examOver || pastDue}
                      />
                    );
                  })()}

                  {comp.type === 'ora' && comp.ora && (
                    <EssayExercise
                      essay={comp.ora}
                      text={String(answers[comp.id] ?? '')}
                      onText={(next) => setAnswers((a) => ({ ...a, [comp.id]: next }))}
                      onSubmit={() => void submitAnswer(comp.id, { action: 'ora', responseText: answers[comp.id] })}
                      onFileError={(text) => setNotice(comp.id, text)}
                      submission={subByComp.get(comp.id)}
                      notice={notices[comp.id]}
                      busy={busy === comp.id || busy === 'exam'}
                      closed={examOver || pastDue}
                    />
                  )}

                  {comp.type === 'quiz_navigation' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {activeUnit.components
                        .filter((c) => c.problem || c.coderunner || c.ora)
                        .map((c, idx) => {
                          const answered = subByComp.has(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              className={'sd-chip ' + (answered ? 'emerald' : 'amber')}
                              style={{ padding: '8px 12px', cursor: 'pointer' }}
                              onClick={() => document.getElementById('bai-' + c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                            >
                              Câu {idx + 1}: {answered ? 'Đã nộp' : 'Chưa nộp'}
                            </button>
                          );
                        })}
                    </div>
                  )}

                  {comp.type === 'exam_result' && (
                    <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 12, padding: 16 }}>
                      <strong>Kết quả bài thi của {studentDisplayLabel}</strong>
                      <ul style={{ display: 'grid', gap: 6, marginTop: 8, fontSize: '0.9rem', color: '#475569', listStyle: 'none', padding: 0 }}>
                        {allSubsections
                          .filter((s) => s.timedExamMinutes)
                          .map((s) => {
                            const score = progress.sectionDetails.flatMap((x) => x.subsections).find((x) => x.id === s.id);
                            return (
                              <li key={s.id}>
                                {s.title}: <b>{score ? `${score.earned}/${score.possible} điểm` : 'chưa có điểm'}</b>
                              </li>
                            );
                          })}
                        <li>
                          Điểm tổng hợp của khoá học: <b>{progress.overallPercent}%</b> ({progress.passed ? 'Đạt' : 'Chưa đạt'})
                        </li>
                      </ul>
                    </div>
                  )}

                  {comp.type === 'zoom_lti' && comp.zoomLti && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                      <div>
                        <p style={{ fontWeight: 650 }}>{comp.zoomLti.scheduleNote}</p>
                        <small style={{ color: '#475569' }}>Giảng viên chủ trì: {comp.zoomLti.instructorEmail}</small>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {comp.zoomLti.meetingUrl && (
                          <a href={comp.zoomLti.meetingUrl} target="_blank" rel="noopener noreferrer" className="sd-btn-primary">
                            Vào phòng học
                          </a>
                        )}
                        <button type="button" onClick={() => setTab('discussion')} className="sd-btn-outline">
                          Đặt câu hỏi trước buổi học
                        </button>
                      </div>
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
                      onClick={() => openUnit(prevFlat.unit.id)}
                    >
                      <ArrowLeft size={14} /> {prevFlat.unit.title}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={completedUnitIds.includes(activeUnit.id) ? 'sd-btn-outline' : 'sd-btn-primary'}
                    disabled={completedUnitIds.includes(activeUnit.id) || busy === 'complete_unit'}
                    onClick={() => void updateUnit('complete_unit', activeUnit.id)}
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
                      onClick={() => openUnit(nextFlat.unit.id)}
                    >
                      Bài tiếp theo <ArrowRight size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 24 }}>
              Mục này chưa có bài nào được xuất bản.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROGRESS */}
      {tab === 'progress' && (
        <div style={{ display: 'grid', gap: 18 }}>
          {course.gradingPolicy.disableProgressGraph && viewAs !== 'staff' ? (
            <div className="sd-chip amber">Biểu đồ tiến độ đang tạm ẩn trong thời gian thi.</div>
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

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 12 }}>
                {progress.categoryBreakdown.filter((cat) => cat.itemCount > 0).map((cat) => (
                  <div key={cat.id} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem' }}>
                      <strong>{gradingName(cat.name)}</strong>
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
                    return (
                      <div key={sub.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.84rem', color: '#475569' }}>
                        <span>{sub.title}</span>
                        <strong>
                          {sub.possible > 0 ? `${sub.earned}/${sub.possible} điểm` : 'Tài liệu đọc'}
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
          {!asking && discError && <p role="alert" className="sd-page-error">{discError}</p>}
          {!asking && (
            <button type="button" className="sd-btn-primary" style={{ width: 'fit-content' }} onClick={() => setAsking(true)}>
              <MessageSquare size={14} /> Đặt câu hỏi
            </button>
          )}
          {asking && <form
            onSubmit={createDiscussion}
            style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 18, padding: 20, display: 'grid', gap: 10 }}
          >
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#003366' }}>Đặt câu hỏi cho lớp</h3>
            {discError && <div role="alert" style={{ color: '#be123c', fontSize: '0.88rem' }}>{discError}</div>}
            <input
              aria-label="Tiêu đề chủ đề"
              autoFocus
              maxLength={200}
              value={postTitle}
              onChange={(e) => setPostTitle(e.target.value)}
              placeholder="Tiêu đề câu hỏi hoặc chủ đề..."
              style={{ padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10 }}
              required
            />
            <textarea
              rows={3}
              aria-label="Nội dung chủ đề"
              maxLength={5000}
              value={postBody}
              onChange={(e) => setPostBody(e.target.value)}
              placeholder="Nội dung chi tiết..."
              style={{ padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10 }}
              required
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="sd-btn-primary" disabled={busy === 'post'}>
                <Send size={14} /> {busy === 'post' ? 'Đang đăng…' : 'Đăng câu hỏi'}
              </button>
              <button type="button" className="sd-btn-outline" onClick={() => setAsking(false)}>
                Huỷ
              </button>
            </div>
          </form>}

          {!discussions.length && (
            <p style={{ textAlign: 'center', color: '#52637a', padding: 16 }}>Chưa có chủ đề nào. Hãy đặt câu hỏi đầu tiên.</p>
          )}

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
                {post.authorName} · {new Date(post.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' })}
              </small>
              <p style={{ fontSize: '0.9rem', lineHeight: 1.55, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{post.body}</p>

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
                  <strong>{rep.authorName.replace(/\s*\(Giảng viên\)$/, '')}</strong>
                  {rep.authorRole === 'staff' && ' · Giảng viên'}
                  <p style={{ marginTop: 4, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{rep.body}</p>
                </div>
              ))}

              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input
                  value={replyDrafts[post.id] || ''}
                  onChange={(e) => setReplyDrafts((r) => ({ ...r, [post.id]: e.target.value }))}
                  placeholder="Viết phản hồi..."
                  aria-label={`Phản hồi chủ đề ${post.title}`}
                  maxLength={5000}
                  style={{ flex: 1, minWidth: 0, padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 9 }}
                />
                <button
                  type="button"
                  className="sd-btn-outline sd-nowrap"
                  disabled={busy === 'reply-' + post.id || !replyDrafts[post.id]?.trim()}
                  onClick={() => sendReply(post.id)}
                >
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
                      onClick={() => openUnit(it.unit.id)}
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
              <div className="sd-rich-text" style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }} dangerouslySetInnerHTML={{ __html: course.handoutsHtml }} />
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
                Ngày cấp: {dateVi(enrollment.certificateIssuedAt)}
              </small>
            </div>
          ) : (
            <p style={{ fontSize: '0.86rem', color: '#64748b' }}>
              {enrollment?.track === 'audit'
                ? 'Bạn đang học dự thính nên không nhận chứng chỉ. Hãy liên hệ giảng viên nếu muốn chuyển sang hệ chứng nhận.'
                : progress.passed
                  ? 'Bạn đã đủ điểm. Giảng viên sẽ cấp chứng chỉ khi xét duyệt lớp.'
                  : 'Hãy đạt đủ điểm yêu cầu. Sau đó giảng viên sẽ xét và cấp chứng chỉ.'}
            </p>
          )}
        </div>
      )}
    </main>
  );
}
