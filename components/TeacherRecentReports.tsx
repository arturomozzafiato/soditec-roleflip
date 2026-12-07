'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { StudentSession } from '@/lib/types';

type RecentReportItem = {
  session: StudentSession;
  lessonTitle: string;
  courseId?: string;
  checkpointCount: number;
};

export default function TeacherRecentReports({
  initialReports,
}: {
  initialReports: RecentReportItem[];
}) {
  const [items, setItems] = useState<RecentReportItem[]>(initialReports);
  const [query, setQuery] = useState('');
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
    }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const q = query.trim().toLocaleLowerCase('vi');
  const filtered = q
    ? items.filter(
        (it) =>
          it.session.name.toLocaleLowerCase('vi').includes(q) ||
          it.lessonTitle.toLocaleLowerCase('vi').includes(q) ||
          (it.session.userEmail || '').toLocaleLowerCase('vi').includes(q),
      )
    : items;

  return (
    <section
      className="panel fields"
      aria-label="Hộp thư báo cáo cá nhân tự động gửi về"
      style={{ marginBottom: 24 }}
    >
      <div className="split">
        <div>
          <span className="sd-chip indigo" style={{ marginBottom: 6 }}>
            <CheckCircle2 size={12} /> Tự động đồng bộ thời gian thực (Admin &amp; Giảng viên)
          </span>
          <h2 style={{ fontSize: '1.18rem', fontWeight: 650 }}>
            Báo cáo cá nhân học viên mới gửi về ({items.length})
          </h2>
          <p className="fine">
            Mỗi khi học viên xem xong một video và vượt qua các điểm dừng của Fein, báo cáo cá nhân sẽ
            tự động đẩy về đây kèm chỉ số chống học vẹt.
          </p>
        </div>
        <button type="button" className="btn small" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw size={14} /> {loading ? 'Đang cập nhật…' : 'Làm mới'}
        </button>
      </div>

      {items.length > 0 && (
        <label className="studio-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm theo tên sinh viên, email hoặc tên video bài giảng…"
            aria-label="Tìm báo cáo cá nhân"
          />
        </label>
      )}

      {!filtered.length ? (
        <div className="empty studio-empty" style={{ padding: '24px 16px' }}>
          <ClipboardList size={28} />
          <p>
            {items.length
              ? 'Không tìm thấy báo cáo khớp từ khoá.'
              : 'Chưa có báo cáo mới. Khi học viên hoàn thành bài giảng, báo cáo sẽ tự động hiện ngay tại đây.'}
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {filtered.slice(0, 12).map(({ session, lessonTitle, checkpointCount }) => {
            const pr = session.personalReport;
            const mastery =
              pr?.masteryScore ??
              Math.round((session.completed.length / Math.max(1, checkpointCount)) * 100);
            const roteFlags =
              pr?.roteFlagsCount ??
              session.turns.filter(
                (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
              ).length;

            return (
              <div
                key={session.id}
                className="sd-lesson-row"
                style={{
                  background: '#f8fafc',
                  border: '1px solid rgba(11, 59, 102, 0.09)',
                  borderRadius: 14,
                  padding: '12px 16px',
                }}
              >
                <div style={{ display: 'grid', gap: 4, flex: '1 1 320px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <strong style={{ fontSize: '0.95rem', color: '#0b3b66' }}>{session.name}</strong>
                    {session.userEmail && (
                      <span className="fine" style={{ fontSize: '0.76rem' }}>
                        ({session.userEmail})
                      </span>
                    )}
                    <span className="badge green">
                      <Award size={12} /> {mastery}%
                    </span>
                    {roteFlags > 0 ? (
                      <span className="badge amber" title="Có lượt trùng sát transcript được Fein yêu cầu diễn đạt lại">
                        <ShieldAlert size={12} /> {roteFlags} lần nhắc học vẹt
                      </span>
                    ) : (
                      <span
                        className="badge"
                        style={{ background: '#e0f2fe', color: '#0b3b66' }}
                      >
                        <ShieldCheck size={12} /> Tự diễn đạt tốt
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 500, color: '#1e293b' }}>
                    Bài giảng: {lessonTitle}
                  </div>
                  <div className="fine" style={{ fontSize: '0.78rem' }}>
                    {session.completed.length}/{checkpointCount} mốc · {session.turns.length} lượt đối
                    thoại
                    {session.finishedAt
                      ? ' · ' +
                        new Date(session.finishedAt).toLocaleString('vi-VN', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : ''}
                  </div>
                  {pr?.aiTakeaway && (
                    <div className="fine" style={{ fontSize: '0.79rem', color: '#334155', marginTop: 2 }}>
                      <em>Fein tổng kết:</em> {pr.aiTakeaway}
                    </div>
                  )}
                </div>

                <Link
                  href={`/teacher/reports/${encodeURIComponent(session.lessonId)}?session=${encodeURIComponent(session.id)}#session-${encodeURIComponent(session.id)}`}
                  className="btn small primary"
                >
                  Xem &amp; Chấm nhận xét <ArrowRight size={14} />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
