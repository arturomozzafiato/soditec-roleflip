'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock3,
  History,
  LogIn,
  MessageSquareText,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { stamp, statusNames, type StudentSession } from '@/lib/types';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';

export interface LearnerReportEntry {
  session: StudentSession;
  lessonTitle: string;
  duration: number;
  checkpointCount: number;
  checkpointTitles: Record<string, string>;
}

type FilterMode = 'all' | 'teacher_feedback' | 'needs_review' | 'strong';

function computeMastery(entry: LearnerReportEntry): number {
  const pr = entry.session.personalReport;
  if (typeof pr?.masteryScore === 'number') return pr.masteryScore;
  return Math.round(
    (entry.session.completed.length / Math.max(1, entry.checkpointCount)) * 100,
  );
}

function computeRoteFlags(entry: LearnerReportEntry): number {
  const pr = entry.session.personalReport;
  if (typeof pr?.roteFlagsCount === 'number') return pr.roteFlagsCount;
  return entry.session.turns.filter(
    (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
  ).length;
}

export default function MyReportsClient({
  reports,
  isSignedIn,
}: {
  reports: LearnerReportEntry[];
  isSignedIn: boolean;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [expandedLessonId, setExpandedLessonId] = useState<string | null>(null);
  const [historyOpenId, setHistoryOpenId] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, LearnerReportEntry[]>();
    for (const item of reports) {
      const list = map.get(item.session.lessonId) || [];
      list.push(item);
      map.set(item.session.lessonId, list);
    }
    return Array.from(map.entries()).map(([lessonId, attempts]) => {
      const latest = attempts[0];
      const bestMastery = Math.max(...attempts.map(computeMastery));
      const teacherNotesCount = attempts.reduce(
        (sum, a) => sum + Object.keys(a.session.reviews || {}).length,
        0,
      );
      return {
        lessonId,
        latest,
        attempts,
        bestMastery,
        teacherNotesCount,
      };
    });
  }, [reports]);

  const kpis = useMemo(() => {
    if (!reports.length) {
      return { lessons: 0, avgMastery: 0, independentRate: 100, teacherFeedbacks: 0 };
    }
    const masteries = grouped.map((g) => computeMastery(g.latest));
    const avgMastery = Math.round(
      masteries.reduce((s, m) => s + m, 0) / Math.max(1, masteries.length),
    );
    const cleanCount = grouped.filter((g) => computeRoteFlags(g.latest) === 0).length;
    const independentRate = Math.round((cleanCount / Math.max(1, grouped.length)) * 100);
    const teacherFeedbacks = grouped.reduce((s, g) => s + g.teacherNotesCount, 0);
    return {
      lessons: grouped.length,
      avgMastery,
      independentRate,
      teacherFeedbacks,
    };
  }, [grouped, reports.length]);

  const visibleGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return grouped.filter((g) => {
      if (q && !g.latest.lessonTitle.toLowerCase().includes(q)) return false;
      const m = computeMastery(g.latest);
      if (filter === 'teacher_feedback') return g.teacherNotesCount > 0;
      if (filter === 'needs_review') return m < 70;
      if (filter === 'strong') return m >= 80;
      return true;
    });
  }, [grouped, query, filter]);

  if (!reports.length) {
    return (
      <section
        className="panel"
        style={{
          padding: '44px 28px',
          textAlign: 'center',
          display: 'grid',
          gap: 12,
          justifyItems: 'center',
        }}
      >
        <ClipboardCheck size={36} color="#0284c7" />
        <h2 style={{ fontSize: '1.18rem', fontWeight: 700, color: '#0b3b66' }}>
          {isSignedIn ? 'Bạn chưa có báo cáo học tập nào' : 'Đăng nhập để đồng bộ báo cáo học tập'}
        </h2>
        <p className="fine" style={{ maxWidth: '46ch', lineHeight: 1.6 }}>
          {isSignedIn
            ? 'Khi bạn hoàn thành một bài giảng tương tác cùng Sâu Fein, điểm nắm bài, nhận xét AI và phản hồi của Giảng viên sẽ tự động lưu tại đây.'
            : 'Đăng nhập bằng tài khoản Sinh viên hoặc Google để lưu và xem lại toàn bộ kết quả Active Recall, nhận xét của Giảng viên trên mọi thiết bị.'}
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          {!isSignedIn && (
            <GlassButton
              asChild
              size="md"
              material="tinted"
              icon={<LogIn />}
              iconPosition="start"
              className="bg-[#0b3b66] text-white"
            >
              <Link href="/login?next=/my-reports">Đăng nhập xem báo cáo</Link>
            </GlassButton>
          )}
          <GlassButton
            asChild
            size="md"
            material={isSignedIn ? 'tinted' : 'clear'}
            icon={<BookOpen />}
            iconPosition="start"
            className={isSignedIn ? 'bg-[#0b3b66] text-white' : 'text-[#0b3b66]'}
          >
            <Link href="/courses">Khám phá khoá học</Link>
          </GlassButton>
        </div>
      </section>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* Top 4 KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 12,
        }}
      >
        <div className="panel" style={{ padding: '14px 16px' }}>
          <span className="fine">Bài học đã hoàn thành</span>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#0b3b66', marginTop: 2 }}>
            {kpis.lessons} <small style={{ fontSize: '0.82rem', fontWeight: 500 }}>bài</small>
          </div>
        </div>
        <div className="panel" style={{ padding: '14px 16px' }}>
          <span className="fine">Mức độ nắm bài TB</span>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#15803d', marginTop: 2 }}>
            {kpis.avgMastery}%
          </div>
        </div>
        <div className="panel" style={{ padding: '14px 16px' }}>
          <span className="fine">Tự diễn đạt độc lập</span>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#0284c7', marginTop: 2 }}>
            {kpis.independentRate}%
          </div>
        </div>
        <div className="panel" style={{ padding: '14px 16px' }}>
          <span className="fine">Phản hồi Giảng viên</span>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#1267d6', marginTop: 2 }}>
            {kpis.teacherFeedbacks}
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div
        className="panel"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 10,
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
          <Search
            size={15}
            style={{
              position: 'absolute',
              left: 11,
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#64748b',
              pointerEvents: 'none',
            }}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên bài học…"
            aria-label="Tìm theo tên bài học"
            style={{
              width: '100%',
              padding: '7px 12px 7px 34px',
              borderRadius: 10,
              border: '1px solid rgba(11, 59, 102, 0.14)',
              fontSize: '0.88rem',
            }}
          />
        </div>

        <div className="min-w-0 max-w-full overflow-x-auto py-1.5 -my-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <GlassTabs<FilterMode>
          aria-label="Lọc báo cáo học tập"
          size="md"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: 'all', label: 'Tất cả' },
            { value: 'teacher_feedback', label: 'Có phản hồi GV' },
            { value: 'needs_review', label: 'Cần ôn (<70%)' },
            { value: 'strong', label: 'Đạt tốt (≥80%)' },
          ]}
          className="!bg-[#0b3b66]/[0.07]"
          highlightClassName="bg-white/95 shadow-sm"
        />
        </div>
      </div>

      {visibleGroups.length === 0 ? (
        <section className="panel" style={{ padding: 28, textAlign: 'center' }}>
          <p className="fine">Không tìm thấy báo cáo nào khớp với bộ lọc hiện tại.</p>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {visibleGroups.map(({ lessonId, latest, attempts, bestMastery, teacherNotesCount }, idx) => {
            const { session, lessonTitle, duration, checkpointCount, checkpointTitles } = latest;
            const mastery = computeMastery(latest);
            const roteFlags = computeRoteFlags(latest);
            const pr = session.personalReport;
            const reviewEntries = Object.entries(session.reviews || {});
            const isExpanded = expandedLessonId === lessonId;
            const isHistoryOpen = historyOpenId === lessonId;

            return (
              <article
                key={lessonId}
                className="panel sd-card-interactive sd-stagger-item"
                style={{
                  ['--stagger-i' as string]: Math.min(idx, 8),
                  padding: '18px 20px',
                  display: 'grid',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 12,
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ display: 'grid', gap: 6, flex: '1 1 320px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      <span className={'badge ' + (mastery >= 70 ? 'green' : 'amber')}>
                        <Award size={13} /> Nắm bài: {mastery}%
                      </span>
                      {attempts.length > 1 && (
                        <span className="badge" style={{ background: '#f1f5f9', color: '#334155' }}>
                          {attempts.length} lần học · Cao nhất {bestMastery}%
                        </span>
                      )}
                      {roteFlags > 0 ? (
                        <span className="badge amber">
                          <ShieldCheck size={13} /> {roteFlags} lần nhắc diễn đạt lại
                        </span>
                      ) : (
                        <span className="badge" style={{ background: '#e0f2fe', color: '#0b3b66' }}>
                          <ShieldCheck size={13} /> Tự diễn đạt
                        </span>
                      )}
                      {teacherNotesCount > 0 && (
                        <span className="badge" style={{ background: '#eff6ff', color: '#1267d6' }}>
                          <MessageSquareText size={13} /> {teacherNotesCount} nhận xét GV
                        </span>
                      )}
                    </div>

                    <h2 style={{ fontSize: '1.12rem', fontWeight: 700, color: '#0b3b66', margin: 0 }}>
                      {lessonTitle}
                    </h2>

                    <p className="fine" style={{ margin: 0 }}>
                      <Clock3 size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      {stamp(duration)} · {session.completed.length}/{checkpointCount} điểm dừng ·{' '}
                      {session.turns.length} lượt trao đổi
                      {session.finishedAt
                        ? ' · ' +
                          new Date(session.finishedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh',
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </p>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setExpandedLessonId(isExpanded ? null : lessonId)}
                    >
                      {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      {isExpanded ? 'Thu gọn chi tiết' : 'Xem chi tiết'}
                    </button>
                    <Link
                      href={`/learn/${encodeURIComponent(session.lessonId)}?session=${encodeURIComponent(session.id)}`}
                      className="btn primary small"
                    >
                      Ôn lại tại phòng học <ArrowRight size={14} />
                    </Link>
                  </div>
                </div>

                {pr?.aiTakeaway && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 10,
                      background: '#f8fafc',
                      border: '1px solid rgba(11, 59, 102, 0.1)',
                      fontSize: '0.86rem',
                      color: '#1e293b',
                      lineHeight: 1.55,
                    }}
                  >
                    <strong style={{ color: '#0b3b66', marginRight: 6 }}>
                      <Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Fein tổng kết:
                    </strong>
                    {pr.aiTakeaway}
                  </div>
                )}

                {isExpanded && (
                  <div
                    style={{
                      borderTop: '1px solid rgba(11, 59, 102, 0.08)',
                      paddingTop: 12,
                      display: 'grid',
                      gap: 10,
                    }}
                  >
                    {reviewEntries.length > 0 && (
                      <div
                        style={{
                          padding: '10px 14px',
                          borderRadius: 10,
                          background: '#eff6ff',
                          border: '1px solid rgba(18, 103, 214, 0.2)',
                          fontSize: '0.85rem',
                          display: 'grid',
                          gap: 6,
                        }}
                      >
                        <strong style={{ color: '#0b3b66' }}>
                          <MessageSquareText size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                          Phản hồi từ Giảng viên ({reviewEntries.length}):
                        </strong>
                        {reviewEntries.map(([cpId, rv]) => (
                          <div key={cpId} style={{ color: '#1e293b' }}>
                            <strong>{checkpointTitles[cpId] || 'Điểm dừng'}:</strong>{' '}
                            <span className="badge" style={{ fontSize: '0.7rem', marginRight: 6 }}>
                              {statusNames[rv.status]}
                            </span>
                            {rv.note || 'Đã ghi nhận đánh giá.'}
                          </div>
                        ))}
                      </div>
                    )}

                    <div style={{ display: 'grid', gap: 8 }}>
                      {Object.entries(checkpointTitles).map(([cpId, cpTitle]) => {
                        const cpTurns = session.turns.filter((t) => t.checkpointId === cpId);
                        const lastEval = cpTurns.at(-1)?.evaluation;
                        const rv = session.reviews?.[cpId];
                        const status = rv?.status ?? lastEval?.status ?? 'missing';
                        return (
                          <div
                            key={cpId}
                            style={{
                              padding: '10px 12px',
                              borderRadius: 10,
                              border: '1px solid rgba(11, 59, 102, 0.09)',
                              background: '#ffffff',
                              display: 'grid',
                              gap: 4,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                              <strong style={{ fontSize: '0.9rem', color: '#0b3b66' }}>{cpTitle}</strong>
                              <span className={'badge ' + (status === 'understood' ? 'green' : 'amber')}>
                                {status === 'missing' ? 'Chưa trả lời' : statusNames[status]}
                              </span>
                            </div>
                            {lastEval?.feedback && (
                              <p style={{ margin: 0, fontSize: '0.84rem', color: '#334155' }}>
                                {lastEval.feedback}
                              </p>
                            )}
                            {cpTurns.length === 0 && (
                              <p className="fine" style={{ margin: 0 }}>
                                Chưa có lượt trả lời tại điểm dừng này.
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {attempts.length > 1 && (
                      <div>
                        <button
                          type="button"
                          className="sd-text-action"
                          onClick={() => setHistoryOpenId(isHistoryOpen ? null : lessonId)}
                        >
                          <History size={14} />{' '}
                          {isHistoryOpen
                            ? 'Ẩn các lần học trước'
                            : `Xem lại ${attempts.length - 1} lần học trước`}
                        </button>
                        {isHistoryOpen && (
                          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
                            {attempts.slice(1).map((prev, idx) => (
                              <div
                                key={prev.session.id}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  padding: '8px 12px',
                                  borderRadius: 8,
                                  background: '#f8fafc',
                                  fontSize: '0.83rem',
                                }}
                              >
                                <span>
                                  Lần {attempts.length - 1 - idx} · Nắm bài{' '}
                                  <strong>{computeMastery(prev)}%</strong> ·{' '}
                                  {prev.session.finishedAt
                                    ? new Date(prev.session.finishedAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
                                    : ''}
                                </span>
                                <Link
                                  href={`/learn/${encodeURIComponent(prev.session.lessonId)}?session=${encodeURIComponent(prev.session.id)}`}
                                  className="sd-text-action"
                                >
                                  Mở báo cáo <CheckCircle2 size={13} />
                                </Link>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
