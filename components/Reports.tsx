'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  Flag,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  UsersRound,
} from 'lucide-react';
import Link from 'next/link';
import { api, json, message } from './api';
import { MathText } from './MathText';
import { WhiteboardStage } from './WhiteboardStage';
import {
  modeNames,
  stamp,
  statusNames,
  masteryOf,
  unmarkedName,
  waitingCount,
  type Checkpoint,
  type Lesson,
  type Status,
  type StudentSession,
} from '@/lib/types';

type Row = {
  examples: string[];
  id: string;
  title: string;
  at: number;
  reviewStart: number;
  gaps: number;
  multiTurn?: number;
  totalTurns?: number;
  counts: Record<Status, number>;
};
type Overview = { rows: Row[]; count: number; generatedAt: string; aiInsight?: string };
type RosterFilter = 'all' | 'unreviewed' | 'rote' | 'low';

export default function Reports({
  lesson,
  initial,
  initialOverview = null,
  focusSessionId,
  demo,
  sampleInitially = false,
}: {
  lesson: Lesson;
  initial: StudentSession[];
  initialOverview?: Overview | null;
  focusSessionId?: string;
  demo: boolean;
  sampleInitially?: boolean;
}) {
  const [sample, setSample] = useState(demo && sampleInitially);
  return (
    <main className="shell studio-page studio-reports">
      <Link className="crumb" href="/teacher">
        <ChevronLeft size={16} />
        Phòng giảng viên
      </Link>
      <div className="page-intro">
        <div>
          <h1>Báo cáo học tập</h1>
          <p>
            {lesson.title} · {lesson.checkpoints.length} điểm dừng
          </p>
        </div>
        <Link href={'/learn/' + lesson.id} className="btn">
          <BookOpen size={16} />
          Mở bài giảng
        </Link>
      </div>
      {demo && (
        <div className="tabs section-block" aria-label="Nguồn báo cáo">
          <button className="tab" aria-pressed={!sample} onClick={() => setSample(false)}>
            Lớp của bạn
          </button>
          <button className="tab" aria-pressed={sample} onClick={() => setSample(true)}>
            Lớp minh họa ({lesson.id === 'latex-1-gioi-thieu' ? 20 : 25})
          </button>
        </div>
      )}
      <ReportView
        key={String(sample)}
        sample={sample}
        lesson={lesson}
        initial={sample === (demo && sampleInitially) ? initial : []}
        initialOverview={sample === (demo && sampleInitially) ? initialOverview : null}
        focusSessionId={!sample ? focusSessionId : undefined}
      />
    </main>
  );
}

function sessionRoteCount(s: StudentSession): number {
  if (typeof s.personalReport?.roteFlagsCount === 'number') return s.personalReport.roteFlagsCount;
  return s.turns.filter((t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase').length;
}

function ReportView({
  lesson,
  initial,
  initialOverview = null,
  focusSessionId,
  sample,
}: {
  lesson: Lesson;
  initial: StudentSession[];
  initialOverview?: Overview | null;
  focusSessionId?: string;
  sample: boolean;
}) {
  const [sessions, setSessions] = useState<StudentSession[]>(initial);
  const [overview, setOverview] = useState<Overview | null>(initialOverview);
  const [filter, setFilter] = useState('');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(
    focusSessionId && initial.some((s) => s.id === focusSessionId)
      ? focusSessionId
      : initial[0]?.id || '',
  );
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [overviewOpen, setOverviewOpen] = useState(Boolean(initialOverview));

  const totalResponses = sessions.reduce((total, s) => total + s.turns.length, 0);
  const uniqueLearners = new Set(sessions.map((s) => s.userId || s.userEmail || s.name)).size;
  const url = '/api/teacher/reports/' + lesson.id;
  const live = useRef(true);
  const sequence = useRef(0);

  async function refresh() {
    const requestId = ++sequence.current;
    setLoading(true);
    try {
      const data = await api<{ sessions: StudentSession[]; overview: Overview | null }>(
        url + (sample ? '?sample=1' : ''),
      );
      if (live.current && requestId === sequence.current) {
        setSessions(data.sessions);
        if (data.overview) setOverview(data.overview);
        setSelectedId((prev) =>
          prev && data.sessions.some((s) => s.id === prev)
            ? prev
            : focusSessionId && data.sessions.some((s) => s.id === focusSessionId)
              ? focusSessionId
              : data.sessions[0]?.id || '',
        );
        setError('');
      }
    } catch (e) {
      if (live.current && requestId === sequence.current) setError(message(e));
    } finally {
      if (live.current && requestId === sequence.current) setLoading(false);
    }
  }

  useEffect(() => {
    live.current = true;
    void refresh();
    const timer = sample
      ? undefined
      : setInterval(() => {
          if (document.visibilityState === 'visible') void refresh();
        }, 30_000);
    return () => {
      clearInterval(timer);
      live.current = false;
      sequence.current++;
    };
  }, [url, sample]);

  async function generate() {
    setBusy(true);
    setError('');
    try {
      const data = await api<{ overview: Overview }>(url, json('POST', { sample }));
      if (live.current) {
        sequence.current++;
        setLoading(false);
        setOverview(data.overview);
        setOverviewOpen(true);
      }
    } catch (e) {
      if (live.current) setError(message(e));
    } finally {
      if (live.current) setBusy(false);
    }
  }

  function updated(s: StudentSession) {
    sequence.current++;
    setSessions((list) => list.map((old) => (old.id === s.id ? s : old)));
  }

  const visibleSessions = useMemo(() => {
    const q = filter.trim().toLocaleLowerCase('vi');
    return sessions.filter((s) => {
      if (q) {
        const hay = `${s.name} ${s.userEmail || ''}`.toLocaleLowerCase('vi');
        if (!hay.includes(q)) return false;
      }
      if (rosterFilter === 'unreviewed') return Object.keys(s.reviews || {}).length === 0 || waitingCount(s) > 0;
      if (rosterFilter === 'rote') return sessionRoteCount(s) > 0;
      if (rosterFilter === 'low') return (masteryOf(s, lesson.checkpoints.length) ?? 100) < 70;
      return true;
    });
  }, [sessions, filter, rosterFilter, lesson.checkpoints.length]);

  const selectedIndex = visibleSessions.findIndex((s) => s.id === selectedId);
  const selectedSession =
    (selectedIndex >= 0 ? visibleSessions[selectedIndex] : visibleSessions[0]) || null;

  const goNextStudent = () => {
    if (visibleSessions.length <= 1) return;
    const idx = selectedIndex >= 0 ? selectedIndex : 0;
    const next = visibleSessions[(idx + 1) % visibleSessions.length];
    if (next) setSelectedId(next.id);
  };

  const goPrevStudent = () => {
    if (visibleSessions.length <= 1) return;
    const idx = selectedIndex >= 0 ? selectedIndex : 0;
    const prev = visibleSessions[(idx - 1 + visibleSessions.length) % visibleSessions.length];
    if (prev) setSelectedId(prev.id);
  };

  return (
    <div className="fields padded">
      {sample && (
        <p className="notice">
          Đây là {lesson.id === 'latex-1-gioi-thieu' ? 20 : 25} lượt học giả lập dùng cho trình diễn.
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="studio-stats report-stats">
        <div>
          <span className="stat-icon moss">
            <UsersRound size={21} />
          </span>
          <span>
            <b>{sessions.length}</b>
            <small>
              {sample
                ? 'Hồ sơ minh họa'
                : sessions.length > uniqueLearners
                  ? `Lượt nộp (${uniqueLearners} học viên)`
                  : 'Báo cáo cá nhân'}
            </small>
          </span>
        </div>
        <div>
          <span className="stat-icon sky">
            <Flag size={21} />
          </span>
          <span>
            <b>{lesson.checkpoints.length}</b>
            <small>Điểm dừng trong bài</small>
          </span>
        </div>
        <div>
          <span className="stat-icon marigold">
            <CircleCheck size={21} />
          </span>
          <span>
            <b>{totalResponses}</b>
            <small>Câu trả lời đã lưu</small>
          </span>
        </div>
      </div>

      {/* Collapsible Class AI Overview */}
      <section className="panel fields">
        <div className="split">
          <div>
            <h2>Tổng quan kiến thức cả lớp</h2>
            <p className="fine">Tổng hợp lỗ hổng theo từng điểm dừng và gợi ý ôn tập chung.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {overview && (
              <button
                type="button"
                className="btn small"
                onClick={() => setOverviewOpen((v) => !v)}
              >
                {overviewOpen ? 'Thu gọn tổng quan' : 'Mở tổng quan'}
              </button>
            )}
            <button
              className="btn primary small"
              disabled={busy || !sessions.length}
              onClick={() => void generate()}
            >
              <ChartNoAxesColumnIncreasing size={15} />
              {busy ? 'Đang tổng hợp…' : overview ? 'Cập nhật tổng quan' : 'Tạo báo cáo tổng quan'}
            </button>
          </div>
        </div>

        {overview && overviewOpen && (
          <div className="fields" style={{ marginTop: 6 }}>
            {overview.aiInsight && (
              <p className="notice" style={{ margin: 0 }}>
                <strong>Fein tổng hợp:</strong> <MathText text={overview.aiInsight} />
              </p>
            )}
            <div style={{ display: 'grid', gap: 8 }}>
              {overview.rows.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: '#f8fafc',
                    border: '1px solid rgba(11, 59, 102, 0.08)',
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.9rem', color: '#0b3b66' }}>{r.title}</strong>
                    <span className="fine">
                      Đã hiểu {r.counts.understood} · Cần củng cố {r.counts.developing} · Nhắc diễn đạt{' '}
                      {r.counts.rephrase}
                    </span>
                  </div>
                  {r.examples.length > 0 && (
                    <div className="fine" style={{ fontSize: '0.8rem' }}>
                      Mẫu câu trả lời cần chú ý: “{r.examples[0]}”
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Master-Detail Grading Workspace */}
      <section className="panel fields" aria-label="Chấm bài theo học viên">
        <div className="split">
          <div>
            <h2>Chấm bài &amp; Nhận xét từng học viên</h2>
            <p className="fine">Chọn một học viên để xem và chấm bài.</p>
          </div>
          <button type="button" className="btn small" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={14} /> {loading ? 'Đang cập nhật…' : 'Làm mới'}
          </button>
        </div>

        {!sessions.length ? (
          <div className="empty">
            <ClipboardList size={36} strokeWidth={1.5} />
            <strong>Chưa có bài nộp</strong>
            <p>Khi học viên hoàn thành bài giảng này, bài nộp sẽ hiển thị tại đây.</p>
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
              gap: 16,
              alignItems: 'start',
            }}
          >
            {/* Left Roster Column */}
            <div
              style={{
                display: 'grid',
                gap: 10,
                maxWidth: 420,
              }}
            >
              <label className="studio-search" style={{ width: '100%', maxWidth: 'none', margin: 0 }}>
                <Search size={15} />
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Tìm tên hoặc email học viên…"
                  aria-label="Tìm học viên"
                />
              </label>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {(
                  [
                    ['all', `Tất cả (${sessions.length})`],
                    ['unreviewed', 'Chưa chấm'],
                    ['rote', 'Cần tự diễn đạt lại'],
                    ['low', 'Nắm bài dưới 70%'],
                  ] as Array<[RosterFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={rosterFilter === key ? 'btn small primary' : 'btn small'}
                    onClick={() => setRosterFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: 'grid',
                  gap: 6,
                  maxHeight: 560,
                  overflowY: 'auto',
                  paddingRight: 4,
                }}
              >
                {visibleSessions.map((s) => {
                  const isActive = selectedSession?.id === s.id;
                  const mastery = masteryOf(s, lesson.checkpoints.length);
                  const rote = sessionRoteCount(s);
                  const reviewedCount = Object.keys(s.reviews || {}).length;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedId(s.id)}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: isActive
                          ? '1.5px solid #1267d6'
                          : '1px solid rgba(11, 59, 102, 0.1)',
                        background: isActive ? '#eff6ff' : '#ffffff',
                        display: 'grid',
                        gap: 4,
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong style={{ fontSize: '0.92rem', color: '#0b3b66' }}>{s.name}</strong>
                        <span className={'badge ' + (mastery !== null && mastery >= 70 ? 'green' : 'amber')}>
                          {mastery === null ? 'Chờ chấm' : `${mastery}%`}
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: '0.76rem', color: '#475569' }}>
                        <span>{s.turns.length} lượt</span>
                        {rote > 0 && (
                          <span style={{ color: '#b45309', fontWeight: 600 }}>
                            · {rote} lần đọc lại lời giảng
                          </span>
                        )}
                        <span style={{ color: reviewedCount > 0 ? '#15803d' : '#64748b' }}>
                          · {reviewedCount > 0 ? `Đã chấm ${reviewedCount}` : 'Chờ chấm'}
                        </span>
                        {waitingCount(s) > 0 && (
                          <span style={{ color: '#854d0e', fontWeight: 600 }}>
                            · {waitingCount(s)} câu chưa ai chấm
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {visibleSessions.length === 0 && (
                  <p className="fine" style={{ padding: 12 }}>
                    Không có học viên nào khớp bộ lọc.
                  </p>
                )}
              </div>
            </div>

            {/* Right Selected Student Detail Column */}
            {selectedSession && (
              <div
                style={{
                  border: '1px solid rgba(11, 59, 102, 0.12)',
                  borderRadius: 14,
                  padding: 16,
                  background: '#ffffff',
                  display: 'grid',
                  gap: 14,
                  gridColumn: 'span 1',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    paddingBottom: 10,
                    borderBottom: '1px solid rgba(11, 59, 102, 0.08)',
                  }}
                >
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#0b3b66' }}>
                      {selectedSession.name}
                    </h3>
                    <p className="fine" style={{ margin: '2px 0 0' }}>
                      {selectedSession.userEmail ? `${selectedSession.userEmail} · ` : ''}
                      {(() => {
                        const mastery = masteryOf(selectedSession, lesson.checkpoints.length);
                        return mastery === null ? unmarkedName : `Nắm bài ${mastery}%`;
                      })()}{' '}
                      ·{' '}
                      {selectedSession.finishedAt
                        ? new Date(selectedSession.finishedAt).toLocaleString('vi-VN')
                        : ''}
                    </p>
                  </div>

                  {visibleSessions.length > 1 && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn small" onClick={goPrevStudent}>
                        <ChevronLeft size={14} /> Trước
                      </button>
                      <button type="button" className="btn small" onClick={goNextStudent}>
                        Tiếp <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>

                {selectedSession.personalReport?.aiTakeaway && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: '#f8fafc',
                      border: '1px solid rgba(11, 59, 102, 0.08)',
                      fontSize: '0.85rem',
                      color: '#1e293b',
                    }}
                  >
                    <strong>Fein nhận xét tổng quan:</strong> <MathText text={selectedSession.personalReport.aiTakeaway} />
                  </div>
                )}

                <div style={{ display: 'grid', gap: 12 }}>
                  {lesson.checkpoints.map((cp) => (
                    <CheckpointReviewCard
                      key={`${selectedSession.id}-${cp.id}`}
                      lesson={lesson}
                      session={selectedSession}
                      cp={cp}
                      sample={sample}
                      onSave={updated}
                      onNextStudent={visibleSessions.length > 1 ? goNextStudent : undefined}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function CheckpointReviewCard({
  lesson,
  session,
  cp,
  sample,
  onSave,
  onNextStudent,
}: {
  lesson: Lesson;
  session: StudentSession;
  cp: Checkpoint;
  sample: boolean;
  onSave: (s: StudentSession) => void;
  onNextStudent?: () => void;
}) {
  const turns = session.turns.filter((t) => t.checkpointId === cp.id);
  const last = turns.at(-1)?.evaluation;
  const review = session.reviews?.[cp.id];
  const effectiveStatus = review?.status ?? last?.status;

  const [status, setStatus] = useState<Status>(effectiveStatus ?? 'developing');
  const [note, setNote] = useState(review?.note || '');
  const [replay, setReplay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setStatus(review?.status ?? last?.status ?? 'developing');
    setNote(review?.note || '');
    setSavedFlag(false);
    setError('');
  }, [session.id, cp.id, review?.status, review?.note, last?.status]);

  async function saveReview(nextStatus: Status, advance: boolean) {
    if (sample || busy) return;
    setBusy(true);
    setError('');
    setSavedFlag(false);
    try {
      const data = await api<{ session: StudentSession }>(
        '/api/teacher/review/' + session.id,
        json('POST', { checkpointId: cp.id, status: nextStatus, note }),
      );
      onSave(data.session);
      setStatus(nextStatus);
      setSavedFlag(true);
      if (advance) onNextStudent?.();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      style={{
        border: '1px solid rgba(11, 59, 102, 0.1)',
        borderRadius: 12,
        padding: 14,
        background: '#fafcff',
        display: 'grid',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <strong style={{ fontSize: '0.95rem', color: '#0b3b66' }}>{cp.title}</strong>
          <div className="fine" style={{ fontSize: '0.78rem' }}>
            {modeNames[cp.mode]} · {stamp(cp.reviewStart)}–{stamp(cp.at)}
          </div>
        </div>
        {effectiveStatus && (
          <span className={'badge ' + (effectiveStatus === 'understood' ? 'green' : 'amber')}>
            <Award size={12} />{' '}
            {review
              ? statusNames[effectiveStatus]
              : last?.unmarked
                ? unmarkedName
                : cp.choices?.length
                  ? effectiveStatus === 'understood'
                    ? 'Đáp án đúng'
                    : 'Chọn sai đáp án'
                  : statusNames[effectiveStatus]}
          </span>
        )}
      </div>

      <p style={{ margin: 0, fontSize: '0.84rem', color: '#334155' }}>
        <strong>Câu hỏi Fein:</strong> <MathText text={cp.prompt} />
      </p>

      {turns.length === 0 ? (
        <p className="fine" style={{ margin: 0 }}>
          Học viên chưa trả lời tại điểm dừng này.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {turns.map((t, i) => (
            <div
              key={i}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: '#ffffff',
                border: '1px solid rgba(11, 59, 102, 0.08)',
                display: 'grid',
                gap: 4,
              }}
            >
              <div style={{ fontSize: '0.84rem', color: '#0f172a' }}>
                <strong>Học viên (Lượt {i + 1}):</strong> {t.answer}
                {t.evaluation.roteSuspected && (
                  <span className="badge amber" style={{ marginLeft: 8, fontSize: '0.7rem' }}>
                    <ShieldAlert size={11} /> Giống lời giảng {t.evaluation.transcriptSimilarity ?? 0}%
                  </span>
                )}
              </div>
              <div className="fine" style={{ fontSize: '0.81rem' }}>
                <strong>Fein:</strong> <MathText text={t.evaluation.feedback} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div>
        <button
          type="button"
          className="btn small"
          aria-expanded={replay}
          onClick={() => setReplay((v) => !v)}
        >
          <PlayCircle size={14} /> {replay ? 'Đóng đoạn bài giảng' : 'Xem đoạn bài giảng'} ·{' '}
          {stamp(cp.reviewStart)}–{stamp(cp.at)}
        </button>

        {replay && (
          <div style={{ marginTop: 10 }}>
            {lesson.video.kind === 'whiteboard' && lesson.whiteboard ? (
              <WhiteboardStage
                audioSrc={lesson.video.src}
                script={lesson.whiteboard}
                stepTimings={lesson.stepTimings}
                duration={lesson.duration}
                title={cp.title}
                autoPlay
                startAt={cp.reviewStart}
                stopAt={cp.at}
              />
            ) : lesson.video.kind === 'mp4' ? (
              <video
                controls
                autoPlay
                preload="metadata"
                src={lesson.video.src}
                style={{ width: '100%', maxWidth: 620, borderRadius: 10, background: '#0f172a' }}
                onLoadedMetadata={(e) => {
                  e.currentTarget.currentTime = cp.reviewStart;
                }}
                onTimeUpdate={(e) => {
                  const video = e.currentTarget;
                  if (video.currentTime >= cp.at && !video.paused) video.pause();
                }}
              />
            ) : (
              <iframe
                allowFullScreen
                allow="autoplay"
                title={'Đoạn ôn ' + cp.title}
                src={
                  'https://www.youtube-nocookie.com/embed/' +
                  lesson.video.src +
                  '?start=' +
                  Math.floor(cp.reviewStart) +
                  '&end=' +
                  Math.ceil(cp.at) +
                  '&autoplay=1'
                }
              />
            )}
          </div>
        )}
      </div>

      {!sample && (
        <div
          style={{
            borderTop: '1px solid rgba(11, 59, 102, 0.08)',
            paddingTop: 10,
            display: 'grid',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span className="fine" style={{ fontSize: '0.8rem', marginRight: 4 }}>
              Đánh giá nhanh:
            </span>
            {(
              [
                ['understood', 'Đã hiểu'],
                ['developing', 'Cần củng cố'],
                ['rephrase', 'Nhắc diễn đạt lại'],
              ] as Array<[Status, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                disabled={busy}
                className={status === val ? 'btn small primary' : 'btn small'}
                onClick={() => void saveReview(val, false)}
              >
                {label}
              </button>
            ))}
            {savedFlag && (
              <span style={{ fontSize: '0.8rem', color: '#15803d', fontWeight: 600 }}>
                <CheckCircle2 size={13} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                Đã lưu
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Nhận xét thêm cho học viên (không bắt buộc)…"
              style={{
                flex: '1 1 240px',
                padding: '7px 11px',
                borderRadius: 9,
                border: '1px solid rgba(11, 59, 102, 0.14)',
                fontSize: '0.85rem',
                background: '#ffffff',
              }}
            />
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => void saveReview(status, false)}
            >
              Lưu nhận xét
            </button>
            {onNextStudent && (
              <button
                type="button"
                className="btn small primary"
                disabled={busy}
                onClick={() => void saveReview(status, true)}
              >
                Lưu &amp; Qua học viên tiếp
              </button>
            )}
          </div>
          {error && (
            <p className="error" role="alert" style={{ margin: 0 }}>
              {error}
            </p>
          )}
        </div>
      )}
    </article>
  );
}
