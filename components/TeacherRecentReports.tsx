'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardList,
  MessageSquareText,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { StudentSession } from '@/lib/types';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';

type RecentReportItem = {
  session: StudentSession;
  lessonTitle: string;
  courseId?: string;
  checkpointCount: number;
};

type TriageFilter = 'all' | 'unreviewed' | 'rote' | 'low_mastery';

export default function TeacherRecentReports({
  initialReports,
}: {
  initialReports: RecentReportItem[];
}) {
  const [items, setItems] = useState<RecentReportItem[]>(initialReports);
  const [query, setQuery] = useState('');
  const [triage, setTriage] = useState<TriageFilter>('all');
  const [lessonFilter, setLessonFilter] = useState<string>('all');
  const [visibleLimit, setVisibleLimit] = useState(10);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/teacher/recent-reports', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { reports: RecentReportItem[] };
        setItems(data.reports);
      }
    } catch {
      // Non-blocking poll
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const lessonOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of items) {
      if (!map.has(it.session.lessonId)) map.set(it.session.lessonId, it.lessonTitle);
    }
    return Array.from(map.entries());
  }, [items]);

  const counts = useMemo(() => {
    let unreviewed = 0;
    let rote = 0;
    let lowMastery = 0;
    for (const it of items) {
      const reviewsCount = Object.keys(it.session.reviews || {}).length;
      if (reviewsCount === 0) unreviewed++;
      const roteFlags =
        it.session.personalReport?.roteFlagsCount ??
        it.session.turns.filter(
          (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
        ).length;
      if (roteFlags > 0) rote++;
      const mastery =
        it.session.personalReport?.masteryScore ??
        Math.round((it.session.completed.length / Math.max(1, it.checkpointCount)) * 100);
      if (mastery < 70) lowMastery++;
    }
    return { unreviewed, rote, lowMastery };
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('vi');
    return items.filter((it) => {
      if (lessonFilter !== 'all' && it.session.lessonId !== lessonFilter) return false;
      if (q) {
        const hay = `${it.session.name} ${it.lessonTitle} ${it.session.userEmail || ''}`.toLocaleLowerCase('vi');
        if (!hay.includes(q)) return false;
      }
      const reviewsCount = Object.keys(it.session.reviews || {}).length;
      const roteFlags =
        it.session.personalReport?.roteFlagsCount ??
        it.session.turns.filter(
          (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
        ).length;
      const mastery =
        it.session.personalReport?.masteryScore ??
        Math.round((it.session.completed.length / Math.max(1, it.checkpointCount)) * 100);

      if (triage === 'unreviewed') return reviewsCount === 0;
      if (triage === 'rote') return roteFlags > 0;
      if (triage === 'low_mastery') return mastery < 70;
      return true;
    });
  }, [items, query, lessonFilter, triage]);

  const visibleItems = filtered.slice(0, visibleLimit);

  return (
    <section
      id="teacher-recent-reports"
      className="panel fields"
      aria-label="Hộp thư báo cáo học viên mới gửi về"
      style={{ marginBottom: 24, display: 'grid', gap: 14 }}
    >
      <div className="split" style={{ alignItems: 'flex-start' }}>
        <div>
          <span className="sd-chip indigo" style={{ marginBottom: 6 }}>
            <CheckCircle2 size={12} /> Đồng bộ báo cáo Active Recall
          </span>
          <h2 style={{ fontSize: '1.16rem', fontWeight: 700, margin: 0 }}>
            Báo cáo học viên mới gửi về ({items.length})
          </h2>
          <p className="fine" style={{ marginTop: 2 }}>
            Ưu tiên chấm các bài chưa có nhận xét hoặc có cảnh báo học vẹt.
          </p>
        </div>
        <GlassButton
          size="sm"
          material="clear"
          icon={<RefreshCw />}
          iconPosition="start"
          className="text-[#0b3b66]"
          disabled={loading}
          onClick={() => void refresh()}
        >
          {loading ? 'Đang cập nhật…' : 'Làm mới'}
        </GlassButton>
      </div>

      {items.length > 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <label className="studio-search" style={{ flex: '1 1 240px', maxWidth: 340, margin: 0 }}>
              <Search size={15} />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setVisibleLimit(10);
                }}
                placeholder="Tìm tên học viên, email, bài học…"
                aria-label="Tìm báo cáo học viên"
              />
            </label>

            {lessonOptions.length > 1 && (
              <select
                value={lessonFilter}
                onChange={(e) => {
                  setLessonFilter(e.target.value);
                  setVisibleLimit(10);
                }}
                aria-label="Lọc theo bài giảng"
                style={{
                  height: 36,
                  borderRadius: 10,
                  border: '1px solid rgba(0, 0, 0, 0.12)',
                  padding: '0 10px',
                  fontSize: '0.84rem',
                  background: '#ffffff',
                }}
              >
                <option value="all">Tất cả bài giảng ({lessonOptions.length})</option>
                {lessonOptions.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="min-w-0 max-w-full overflow-x-auto py-1.5 -my-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <GlassTabs<TriageFilter>
            aria-label="Lọc báo cáo học viên"
            size="md"
            value={triage}
            onValueChange={(next) => {
              setTriage(next);
              setVisibleLimit(10);
            }}
            options={[
              { value: 'all', label: `Tất cả (${items.length})` },
              { value: 'unreviewed', label: `Chưa nhận xét (${counts.unreviewed})` },
              { value: 'rote', label: `Học vẹt (${counts.rote})` },
              { value: 'low_mastery', label: `Nắm bài <70% (${counts.lowMastery})` },
            ]}
            className="!bg-[#0b3b66]/[0.07]"
            highlightClassName="bg-white/95 shadow-sm"
          />
          </div>
        </div>
      )}

      {!filtered.length ? (
        <div
          style={{
            padding: '22px 16px',
            borderRadius: 12,
            background: '#f8fafc',
            textAlign: 'center',
            color: '#64748b',
            fontSize: '0.9rem',
          }}
        >
          <ClipboardList size={24} style={{ display: 'block', margin: '0 auto 6px', opacity: 0.6 }} />
          {items.length === 0
            ? 'Chưa có học viên nào hoàn thành bài giảng. Khi học viên kết thúc bài học, báo cáo sẽ tự động hiện tại đây.'
            : 'Không có báo cáo nào khớp với bộ lọc hiện tại.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {visibleItems.map((it) => {
            const pr = it.session.personalReport;
            const mastery =
              pr?.masteryScore ??
              Math.round((it.session.completed.length / Math.max(1, it.checkpointCount)) * 100);
            const roteFlags =
              pr?.roteFlagsCount ??
              it.session.turns.filter(
                (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
              ).length;
            const reviewedCount = Object.keys(it.session.reviews || {}).length;

            return (
              <div
                key={it.session.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: '1px solid rgba(11, 59, 102, 0.1)',
                  background: reviewedCount === 0 ? '#ffffff' : '#f8fafc',
                }}
              >
                <div style={{ display: 'grid', gap: 4, minWidth: 0, flex: '1 1 320px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <strong style={{ fontSize: '0.93rem', color: '#0b3b66' }}>{it.session.name}</strong>
                    {it.session.userEmail && (
                      <span className="fine" style={{ fontSize: '0.78rem' }}>
                        {it.session.userEmail}
                      </span>
                    )}
                    <span className={'badge ' + (mastery >= 70 ? 'green' : 'amber')}>
                      <Award size={12} /> {mastery}%
                    </span>
                    {roteFlags > 0 ? (
                      <span className="badge amber">
                        <ShieldAlert size={12} /> {roteFlags} học vẹt
                      </span>
                    ) : (
                      <span className="badge">
                        <ShieldCheck size={12} /> Tự diễn đạt
                      </span>
                    )}
                    <span className={'badge ' + (reviewedCount > 0 ? 'green' : '')}>
                      <MessageSquareText size={12} />{' '}
                      {reviewedCount > 0 ? `Đã chấm ${reviewedCount} mốc` : 'Chờ nhận xét'}
                    </span>
                  </div>

                  <div style={{ fontSize: '0.83rem', color: '#334155' }}>
                    <strong>{it.lessonTitle}</strong> · {it.session.completed.length}/{it.checkpointCount}{' '}
                    điểm dừng
                    {it.session.finishedAt
                      ? ' · ' +
                        new Date(it.session.finishedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh',
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : ''}
                  </div>
                </div>

                <Link
                  href={`/teacher/reports/${encodeURIComponent(it.session.lessonId)}?session=${encodeURIComponent(it.session.id)}`}
                  className={reviewedCount === 0 ? 'btn small primary' : 'btn small'}
                >
                  {reviewedCount === 0 ? 'Chấm bài' : 'Xem lại'} <ArrowRight size={14} />
                </Link>
              </div>
            );
          })}

          {filtered.length > visibleItems.length && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
              <span className="fine">
                Đang hiển thị {visibleItems.length} / {filtered.length} báo cáo
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() => setVisibleLimit((n) => n + 10)}
              >
                Xem thêm ({Math.min(10, filtered.length - visibleItems.length)} báo cáo nữa)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
