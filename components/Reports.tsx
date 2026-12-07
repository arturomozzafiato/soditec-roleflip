'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ChartNoAxesColumnIncreasing,
  RefreshCw,
  ChevronLeft,
  BookOpen,
  Flag, Search, UsersRound, CircleCheck, PlayCircle, ClipboardList,
} from 'lucide-react';
import Link from 'next/link';
import { api, json, message } from './api';
import { WhiteboardStage } from './WhiteboardStage';
import {
  statusNames,
  stamp,
  modeNames,
  type Checkpoint,
  type Status,
  type Lesson,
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
          <p>{lesson.title} · {lesson.checkpoints.length} điểm dừng</p>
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
  const [sessions, setSessions] = useState(initial),
    [overview, setOverview] = useState<Overview | null>(initialOverview);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const visible = sessions.filter(s => s.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  const totalResponses = sessions.reduce((sum,s) => sum+s.turns.length,0);
  useEffect(() => {
    if (!focusSessionId) return;
    const el = document.getElementById('session-' + focusSessionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusSessionId, sessions.length]);

  const uniqueLearners = new Set(sessions.map((s) => s.userId || s.userEmail || s.name)).size;
  const url = '/api/teacher/reports/' + lesson.id,
    live = useRef(true),
    sequence = useRef(0);
  async function refresh() {
    const requestId = ++sequence.current;
    setLoading(true);
    try {
      const data = await api<{ sessions: StudentSession[]; overview: Overview | null }>(url + (sample ? '?sample=1' : ''));
      if (live.current && requestId === sequence.current) {
        setSessions(data.sessions);
        setOverview(data.overview);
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
        }, 10000);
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
    setOverview(null);
  }
  return (
    <div className="fields padded">
      {sample && <p className="notice">Đây là {lesson.id === 'latex-1-gioi-thieu' ? 20 : 25} lượt học giả lập dùng cho trình diễn.</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="studio-stats report-stats">
        <div>
          <span className="stat-icon moss"><UsersRound size={21}/></span>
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
        <div><span className="stat-icon sky"><Flag size={21}/></span><span><b>{lesson.checkpoints.length}</b><small>Điểm dừng trong bài</small></span></div>
        <div><span className="stat-icon marigold"><CircleCheck size={21}/></span><span><b>{totalResponses}</b><small>Câu trả lời đã lưu</small></span></div>
      </div>
      <section className="panel fields">
        <div className="split">
          <div>
            <h2>Tổng quan kiến thức</h2>
            <p className="fine">Dùng lượt hoàn thành gần nhất trên mỗi trình duyệt để tổng hợp theo điểm dừng.</p>
          </div>
          <button
            className="btn primary"
            disabled={busy || !sessions.length}
            onClick={() => void generate()}
          >
            <ChartNoAxesColumnIncreasing size={17} />
            {busy ? 'Đang tổng hợp…' : overview ? 'Cập nhật báo cáo tổng quan' : 'Tạo báo cáo tổng quan'}
          </button>
        </div>
        {!overview ? (
          <p className="fine">
            {sessions.length
              ? 'Đã có ' + sessions.length + ' báo cáo cá nhân. Có thể tổng hợp các lượt gần nhất của lớp.'
              : 'Tổng quan sẽ sẵn sàng khi có học viên hoàn thành bài.'}
          </p>
        ) : (
          <div className="workspace-note teacher-summary" aria-live="polite">
            <h3>
              {overview.rows[0]?.gaps
                ? 'Ưu tiên ôn lại · ' + overview.rows[0].title
                : 'Lớp đã giải thích được các ý chính'}
            </h3>
            <p className="fine">
              Từ {overview.count} học viên (lượt mới nhất mỗi trình duyệt) · Cập nhật lúc{' '}
              {new Date(overview.generatedAt).toLocaleTimeString('vi-VN', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
            {overview.aiInsight && (
              <p className="notice" style={{ marginTop: 10 }}>
                <strong>AI Phân tích lớp học (Gemini):</strong> {overview.aiInsight}
              </p>
            )}
            {overview.rows.map((r) => (
              <article key={r.id}>
                <div className="split">
                  <b>{r.title}</b>
                  <span className="time-chip">
                    {stamp(r.reviewStart)} – {stamp(r.at)}
                  </span>
                </div>
                <div className="bar">
                  <i style={{ width: (100 * r.gaps) / Math.max(1, overview.count) + '%' }} />
                </div>
                <div className="fine">
                  <b>
                    {r.gaps}/{overview.count} cần ôn lại
                  </b>{' '}
                  · {r.counts.developing} cần củng cố · {r.counts.rephrase} cần diễn đạt lại ·{' '}
                  {r.counts.understood} đã giải thích được
                  {typeof r.multiTurn === 'number' && r.multiTurn > 0 ? ` · ${r.multiTurn} bạn cần ≥2 lượt` : ''}
                </div>
                {r.examples.length > 0 && <details className="reading padded"><summary>Ví dụ từ các câu trả lời cần ôn</summary>{r.examples.map(text=><blockquote key={text} className="quote">{text}</blockquote>)}</details>}
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="panel fields studio-result-panel">
        <div className="split">
          <div>
            <h2>Kết quả từng sinh viên</h2>
            <p className="fine">
              {sample
                ? `${lesson.id === 'latex-1-gioi-thieu' ? 20 : 25} hồ sơ minh họa.`
                : 'Mỗi lượt hoàn thành có một báo cáo riêng. Danh sách tự cập nhật mỗi 10 giây.'}
            </p>
          </div>
          <button className="btn small" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={15} />
            {loading ? 'Đang tải…' : 'Làm mới'}
          </button>
        </div>
        {!sessions.length && (
          <div className="empty studio-empty">
            <ClipboardList size={30} />
            <p>{loading ? 'Đang tải kết quả…' : 'Chưa có học viên hoàn thành bài giảng.'}</p>
          </div>
        )}
        {sessions.length > 0 && <label className="studio-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Tìm theo tên sinh viên" aria-label="Tìm theo tên sinh viên"/></label>}
        {sessions.length>0 && !visible.length && <p className="fine">Chưa có sinh viên khớp với tên đang tìm.</p>}
        {visible.map((s) => {
          const isFocused = focusSessionId === s.id;
          return (
          <details
            key={s.id}
            id={'session-' + s.id}
            open={isFocused || undefined}
            className="student-detail reading"
            style={
              isFocused
                ? { border: '1.5px solid #1267d6', background: '#f8fbff', borderRadius: 14 }
                : undefined
            }
          >
            <summary>
              <span className="student-avatar" aria-hidden="true">{s.name.trim().split(/\s+/).map(n=>n[0]).slice(-2).join('').toUpperCase()}</span>
              <span className="studio-student-name">
                {s.name}{' '}
                <span className="fine">
                  {' '}
                  · {s.completed.length} điểm dừng · {s.turns.length} lượt trả lời
                  {s.personalReport ? ` · Nắm bài ${s.personalReport.masteryScore}%` : ''}
                  {s.personalReport?.roteFlagsCount
                    ? ` · ${s.personalReport.roteFlagsCount} lần nhắc học vẹt`
                    : ''}
                  {s.finishedAt &&
                    !sample &&
                    ' · ' +
                      new Date(s.finishedAt).toLocaleString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                </span>
              </span>
            </summary>
            {s.personalReport?.aiTakeaway && (
              <p className="notice" style={{ margin: '8px 0 12px' }}>
                <strong>Tổng kết cá nhân từ Fein:</strong> {s.personalReport.aiTakeaway}
              </p>
            )}
            {lesson.checkpoints.map((cp) => (
              <CheckpointReview key={cp.id} cp={cp} lesson={lesson} session={s} sample={sample} onUpdate={updated} />
            ))}
          </details>
          );
        })}
      </section>
    </div>
  );
}
function CheckpointReview({
  cp,
  lesson,
  session,
  sample,
  onUpdate,
}: {
  cp: Checkpoint;
  lesson: Lesson;
  session: StudentSession;
  sample: boolean;
  onUpdate: (s: StudentSession) => void;
}) {
  const turns = session.turns.filter((t) => t.checkpointId === cp.id),
    review = session.reviews?.[cp.id],
    last = turns.at(-1)?.evaluation;
  const [replay, setReplay] = useState(false);
  const current = review?.status || last?.status || 'developing';
  const [status, setStatus] = useState<Status>(current),
    [note, setNote] = useState(review?.note || ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <div className="editor-cp padded">
      <div className="split">
        <h3>{cp.title}</h3>
        <span className={'badge ' + (current === 'understood' ? 'green' : 'amber')}>
          {statusNames[current]}
        </span>
      </div>
      <p className="fine">
        {modeNames[cp.mode]} · {stamp(cp.at)}
      </p>
      <p>
        <b>Fein</b> · {cp.prompt}
      </p>
      {turns.map((t, i) => (
        <div key={i}>
          <blockquote className="quote">
            <b>{session.name} (Lượt {i + 1})</b> · {t.answer}
            {typeof t.evaluation.transcriptSimilarity === 'number' && (
              <span
                className="fine"
                style={{
                  marginLeft: 8,
                  padding: '1px 7px',
                  borderRadius: 999,
                  background:
                    t.evaluation.roteSuspected && t.evaluation.transcriptSimilarity >= 75
                      ? '#fef3c7'
                      : '#f1f5f9',
                  color:
                    t.evaluation.roteSuspected && t.evaluation.transcriptSimilarity >= 75
                      ? '#92400e'
                      : '#475569',
                  fontSize: '0.73rem',
                }}
              >
                {t.evaluation.roteSuspected && t.evaluation.transcriptSimilarity >= 75
                  ? `Nghi học vẹt (${t.evaluation.transcriptSimilarity}% trùng lời giảng)`
                  : `Tương đồng transcript: ${t.evaluation.transcriptSimilarity}%`}
              </span>
            )}
          </blockquote>
          <p className="fine">
            <b>Fein</b> · {t.evaluation.feedback}
          </p>
        </div>
      ))}
      {last && (
        <p className="fine">
          {sample ? 'Câu trả lời minh họa' : 'Căn cứ từ học liệu'} · {last.evidence}
        </p>
      )}
      <div className="studio-evidence">
        <button type="button" className="btn small" aria-expanded={replay} onClick={()=>setReplay(!replay)}><PlayCircle size={15}/>{replay?'Đóng đoạn ôn':'Xem đoạn ôn'} · {stamp(cp.reviewStart)}–{stamp(cp.at)}</button>
        {replay && (lesson.video.kind==='whiteboard' && lesson.whiteboard ? (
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
        ) : lesson.video.kind==='mp4'?<video controls autoPlay preload="metadata" src={lesson.video.src}
          style={{ width: '100%', maxWidth: 620, borderRadius: 12, background: '#0f172a', border: '1px solid #1e293b' }}
          onLoadedMetadata={e=>{e.currentTarget.currentTime=cp.reviewStart;}}
          onTimeUpdate={e=>{const video=e.currentTarget; if(video.currentTime>=cp.at && !video.paused) video.pause();}} />:
          <iframe allowFullScreen allow="autoplay" title={'Đoạn ôn '+cp.title} src={'https://www.youtube-nocookie.com/embed/'+lesson.video.src+'?start='+Math.floor(cp.reviewStart)+'&end='+Math.ceil(cp.at)+'&autoplay=1'} />)}
      </div>
      {review && <p className="notice">Nhận xét của giảng viên · {review.note}</p>}
      {!sample && (
        <details className="reading">
          <summary>Điều chỉnh nhận xét</summary>
          <form
            className="fields"
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              setBusy(true);
              try {
                const r = await api<{ session: StudentSession }>(
                  '/api/teacher/review/' + session.id,
                  json('POST', { checkpointId: cp.id, status, note }),
                );
                onUpdate(r.session);
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="field">
              Mức độ hiểu
              <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
                {Object.entries(statusNames).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Nhận xét cho học viên
              <textarea
                value={note}
                rows={2}
                maxLength={700}
                required
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div>
              <button className="btn small primary" disabled={busy}>
                {busy ? 'Đang lưu…' : 'Lưu nhận xét'}
              </button>
            </div>
          </form>
        </details>
      )}
    </div>
  );
}

