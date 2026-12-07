import Link from 'next/link';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  MessageSquareText,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { currentUser, learnerIdentity } from '@/lib/auth';
import { listLearnerFinishedSessions } from '@/lib/store';
import { stamp } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function MyReportsPage() {
  const [owner, user] = await Promise.all([learnerIdentity(), currentUser()]);
  const reports = listLearnerFinishedSessions(owner, user?.id, 50);

  return (
    <main className="sd-container" style={{ paddingTop: 28, paddingBottom: 72 }}>
      <div className="sd-section-header" style={{ marginBottom: 24, alignItems: 'flex-end' }}>
        <div>
          <h1
            style={{
              fontSize: 'clamp(1.8rem, 3.2vw, 2.35rem)',
              fontWeight: 700,
              letterSpacing: '-0.025em',
              color: 'var(--sd-navy, #0b3b66)',
            }}
          >
            Báo cáo học tập
          </h1>
        </div>
        <Link href="/courses" className="sd-btn-outline">
          Khoá học <ArrowRight size={15} />
        </Link>
      </div>

      {!reports.length ? (
        <section
          className="panel"
          style={{
            padding: 40,
            textAlign: 'center',
            display: 'grid',
            gap: 10,
            justifyItems: 'center',
          }}
        >
          <ClipboardCheck size={32} color="#0284c7" />
          <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>Chưa có báo cáo nào</h2>
          <p className="fine" style={{ maxWidth: '42ch' }}>
            Báo cáo kết quả sẽ tự động lưu lại sau khi bạn hoàn thành bài học.
          </p>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {reports.map(({ session, lessonTitle, duration, checkpointCount }) => {
            const pr = session.personalReport;
            const mastery =
              pr?.masteryScore ??
              Math.round((session.completed.length / Math.max(1, checkpointCount)) * 100);
            const roteFlags =
              pr?.roteFlagsCount ??
              session.turns.filter(
                (t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase',
              ).length;
            const reviewEntries = Object.values(session.reviews || {});

            return (
              <article
                key={session.id}
                className="panel"
                style={{
                  padding: '20px 22px',
                  display: 'grid',
                  gap: 12,
                }}
              >
                <div className="split">
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <span className="badge green">
                        <Award size={13} /> Nắm bài: {mastery}%
                      </span>
                      <span
                        className={'badge ' + (roteFlags === 0 ? '' : 'amber')}
                        style={
                          roteFlags === 0
                            ? { background: '#e0f2fe', color: '#0b3b66' }
                            : undefined
                        }
                      >
                        <ShieldCheck size={13} />{' '}
                        {roteFlags === 0
                          ? 'Tự diễn đạt bằng lời riêng'
                          : `${roteFlags} lần nhắc chống học vẹt`}
                      </span>
                      <span className="fine" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <CheckCircle2 size={13} color="#15803d" /> Đã gửi tới giảng viên
                      </span>
                    </div>
                    <h2 style={{ fontSize: '1.15rem', fontWeight: 650, marginTop: 8 }}>
                      {lessonTitle}
                    </h2>
                    <p className="fine" style={{ marginTop: 4 }}>
                      <Clock3 size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Thời lượng {stamp(duration)} · {session.completed.length}/{checkpointCount} điểm
                      dừng · {session.turns.length} lượt trả lời Fein
                      {session.finishedAt
                        ? ' · Hoàn thành ' +
                          new Date(session.finishedAt).toLocaleString('vi-VN', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </p>
                  </div>

                  <Link
                    href={`/learn/${encodeURIComponent(session.lessonId)}?session=${encodeURIComponent(session.id)}`}
                    className="btn primary"
                  >
                    Xem chi tiết &amp; Ôn lại <ArrowRight size={15} />
                  </Link>
                </div>

                {pr?.aiTakeaway && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: '#f8fafc',
                      border: '1px solid rgba(11, 59, 102, 0.1)',
                      fontSize: '0.86rem',
                      color: '#1e293b',
                    }}
                  >
                    <strong style={{ color: '#0b3b66', marginRight: 6 }}>
                      <Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Nhận xét của Fein:
                    </strong>
                    {pr.aiTakeaway}
                  </div>
                )}

                {reviewEntries.length > 0 && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: '#eff6ff',
                      borderLeft: '3px solid #1267d6',
                      fontSize: '0.85rem',
                    }}
                  >
                    <strong style={{ color: '#0b3b66', display: 'block', marginBottom: 4 }}>
                      <MessageSquareText size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                      Phản hồi từ Giảng viên ({reviewEntries.length}):
                    </strong>
                    {reviewEntries.map((rv, idx) => (
                      <div key={idx} style={{ color: '#1e293b' }}>
                        • {rv.note}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
