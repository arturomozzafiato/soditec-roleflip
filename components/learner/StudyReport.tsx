'use client';

import Link from 'next/link';
import {
  masteryOf,
  modeNames,
  stamp,
  statusNames,
  unmarkedName,
  type Checkpoint,
  type StudentLesson,
  type StudentSession,
} from '@/lib/types';
import { MathText } from '@/components/MathText';
import {
  Award,
  ChartNoAxesColumnIncreasing,
  CheckCheck,
  FileText,
  Printer,
  Repeat2,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export function StudyReport({
  lesson,
  session,
  onReview,
}: {
  lesson: StudentLesson;
  session: StudentSession;
  onReview: (checkpoint: Checkpoint) => void;
}) {
  const rows = lesson.checkpoints.map((checkpoint) => {
    const turns = session.turns.filter((turn) => turn.checkpointId === checkpoint.id);
    const result = turns.at(-1)?.evaluation;
    const teacher = session.reviews?.[checkpoint.id];
    const status = teacher?.status || result?.status || 'developing';
    const hadRote = turns.some((t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase');
    const hadDeepening = turns.some((t) => t.evaluation.deepeningAsked);
    return { checkpoint, turns, result, teacher, status, hadRote, hadDeepening };
  });

  const pr = session.personalReport;
  const passedCount = rows.filter((item) => item.status === 'understood').length;
  const waiting = rows.filter((item) => item.result?.unmarked && !item.teacher).length;
  const masteryScore = masteryOf(session, rows.length);
  const roteFlags =
    pr?.roteFlagsCount ??
    session.turns.filter((t) => t.evaluation.roteSuspected || t.evaluation.status === 'rephrase').length;

  return (
    <section className="rf-report" aria-labelledby="rf-report-title">
      <div className="rf-report-header">
        <div>
          <p className="rf-eyebrow">Báo cáo cá nhân · {session.name}</p>
          <h2 id="rf-report-title">Kết quả bài học</h2>
        </div>
        <span className="rf-done-mark" aria-hidden="true">
          <CheckCheck size={22} />
        </span>
      </div>

      {/* Auto-sent to Lecturer/Admin Dashboard confirmation */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '10px 14px',
          borderRadius: 12,
          background: '#f0f7ff',
          border: '1px solid rgba(18, 103, 214, 0.2)',
          fontSize: '0.84rem',
          color: '#0b3b66',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
          <Send size={15} />
          Giảng viên đã nhận được kết quả của bạn. Bấm «Xem lại» ở từng câu để ôn đúng đoạn bài giảng.
        </span>
        <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="rf-secondary"
            onClick={() => window.print()}
            style={{ padding: '5px 11px', fontSize: '0.78rem' }}
          >
            <Printer size={14} /> In / Lưu PDF
          </button>
          <Link
            href="/my-reports"
            className="rf-secondary"
            style={{ padding: '5px 11px', fontSize: '0.78rem', textDecoration: 'none' }}
          >
            <FileText size={14} /> Tất cả báo cáo của tôi
          </Link>
        </div>
      </div>

      <dl className="rf-report-stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <div>
          <dt>
            <Award size={15} /> Mức độ nắm bài
          </dt>
          {masteryScore === null ? (
            <dd style={{ fontSize: '1.02rem' }}>{rows.length ? unmarkedName : 'Không có câu hỏi'}</dd>
          ) : (
            <dd>
              {masteryScore}
              <small>%</small>
            </dd>
          )}
        </div>
        <div>
          <dt>
            <CheckCheck size={15} /> Đạt mục tiêu
          </dt>
          <dd>
            {passedCount}
            <small>
              /{rows.length} điểm dừng{waiting > 0 && ` · ${waiting} chờ chấm`}
            </small>
          </dd>
        </div>
        <div>
          <dt>
            <ShieldCheck size={15} /> Bằng lời của bạn
          </dt>
          <dd style={{ fontSize: '1.02rem' }}>
            {roteFlags === 0 ? 'Có' : `${roteFlags} lần được nhắc`}
          </dd>
        </div>
      </dl>

      {pr?.aiTakeaway && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 14,
            background: '#fefce8',
            border: '1px solid rgba(234, 179, 8, 0.35)',
            color: '#713f12',
            fontSize: '0.88rem',
            lineHeight: 1.55,
          }}
        >
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
            <Sparkles size={15} /> Tổng kết cá nhân từ Fein:
          </strong>
          <div><MathText text={pr.aiTakeaway} /></div>
        </div>
      )}

      {rows.map(({ checkpoint, turns, result, teacher, status, hadRote, hadDeepening }) => (
        <article key={checkpoint.id} className="rf-result">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span className={'rf-result-status rf-status-' + status}>
              {checkpoint.choices?.length && !teacher
                ? status === 'understood'
                  ? 'Đáp án đúng'
                  : 'Cần xem lại lời giải'
                : result?.unmarked && !teacher
                  ? unmarkedName
                  : statusNames[status]}
            </span>
            {hadDeepening && status === 'understood' && (
              <span
                style={{
                  fontSize: '0.73rem',
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: '#e0f2fe',
                  color: '#0b3b66',
                  fontWeight: 600,
                }}
              >
                Đã vượt câu hỏi đào sâu &amp; ví dụ
              </span>
            )}
            {hadRote && (
              <span
                style={{
                  fontSize: '0.73rem',
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: '#fef3c7',
                  color: '#92400e',
                  fontWeight: 600,
                }}
              >
                Đã được nhắc nói bằng lời của mình
              </span>
            )}
          </div>
          <h3>{checkpoint.title}</h3>
          <p className="rf-hint">
            {modeNames[checkpoint.mode]} ·{' '}
            {checkpoint.choices?.length && status === 'understood' && !teacher
              ? turns.length > 1
                ? `Đúng ở lần thứ ${turns.length}`
                : 'Đúng ngay lần đầu'
              : `${turns.length} lượt trao đổi`}
          </p>
          {teacher?.note && (
            <p
              style={{
                padding: '8px 12px',
                borderRadius: 10,
                background: '#f0f7ff',
                borderLeft: '3px solid #1267d6',
              }}
            >
              <strong>Giảng viên nhận xét:</strong> {teacher.note}
            </p>
          )}
          {result?.unmarked && teacher ? (
            <p>Giảng viên đã xem và chấm câu trả lời này.</p>
          ) : (
            result?.feedback && <p><MathText text={result.feedback} /></p>
          )}
          {result?.evidence && <p className="rf-report-evidence"><MathText text={result.evidence} /></p>}
          <div className="rf-result-actions">
            <button type="button" className="rf-secondary" onClick={() => onReview(checkpoint)}>
              <RotateCcw size={15} /> Xem lại {stamp(checkpoint.reviewStart)} – {stamp(checkpoint.at)}
            </button>
            <details>
              <summary>Xem trao đổi ({turns.length} lượt)</summary>
              <div className="rf-transcript">
                <p>
                  <b style={{ display: 'block', fontSize: '0.76rem', color: '#52637a', marginBottom: 2 }}>Fein: </b>
                  <MathText text={checkpoint.prompt} />
                </p>
                {turns.map((turn, i) => (
                  <div key={i}>
                    <p>
                      <b style={{ display: 'block', fontSize: '0.76rem', color: '#0b3b66', marginBottom: 2 }}>
                        Bạn (Lượt {i + 1}):{' '}
                      </b>
                      {turn.answer}
                    </p>
                    <p>
                      <b style={{ display: 'block', fontSize: '0.76rem', color: '#52637a', marginBottom: 2 }}>Fein: </b>
                      <MathText text={turn.evaluation.feedback} />
                    </p>
                  </div>
                ))}
              </div>
            </details>
          </div>
        </article>
      ))}
    </section>
  );
}
