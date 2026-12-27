'use client';

import { useId } from 'react';
import { FileText, Send } from 'lucide-react';
import { MathText } from '@/components/MathText';
import { awaitsGrading, hasAnswer } from '@/lib/lms-grading';
import type { CodeRunnerData, ORAData, ProblemData, ProblemSubmissionRecord } from '@/lib/lms-types';

export type ExerciseNotice = { tone: 'good' | 'info' | 'error'; text: string };

const NOTICE_COLORS: Record<ExerciseNotice['tone'], { background: string; border: string; color: string }> = {
  good: { background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46' },
  info: { background: '#eff6ff', border: '1px solid #bfdbfe', color: '#0b3b66' },
  error: { background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b' },
};

function Notice({ notice }: { notice: ExerciseNotice }) {
  return (
    <div
      role={notice.tone === 'error' ? 'alert' : 'status'}
      style={{ padding: '10px 14px', borderRadius: 11, fontSize: '0.88rem', whiteSpace: 'pre-line', ...NOTICE_COLORS[notice.tone] }}
    >
      <MathText text={notice.text} />
    </div>
  );
}

/** What happened to work that a lecturer has to grade. */
function gradingNotice(submission: ProblemSubmissionRecord): ExerciseNotice {
  if (awaitsGrading(submission)) return { tone: 'info', text: 'Đã nộp bài. Đang chờ giảng viên chấm.' };
  const comment = submission.staffComment || submission.oraState?.staffComment;
  return {
    tone: submission.score >= submission.maxScore ? 'good' : 'info',
    text: `Điểm: ${submission.score}/${submission.maxScore}` + (comment ? `\nNhận xét: ${comment}` : ''),
  };
}

type Shared = {
  submission?: ProblemSubmissionRecord;
  notice?: ExerciseNotice;
  busy: boolean;
  /** The exam is over, so nothing can be changed any more. */
  closed: boolean;
};

const CHOICE_STYLE = (selected: boolean) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 10,
  padding: '11px 14px',
  border: '1px solid ' + (selected ? '#0b5ed7' : '#cbd5e1'),
  background: selected ? '#eff6ff' : '#fff',
  borderRadius: 10,
  cursor: 'pointer',
  minWidth: 0,
});
const FIELD_STYLE = { padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10, minWidth: 0 };
const PLAIN_FIELDSET = { border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 };

export function ProblemExercise({
  problem,
  answer,
  onAnswer,
  onSubmit,
  staffView,
  submission,
  notice,
  busy,
  closed,
}: Shared & {
  problem: ProblemData;
  answer: unknown;
  onAnswer: (answer: unknown) => void;
  onSubmit: () => void;
  staffView: boolean;
}) {
  const promptId = useId();
  const used = submission?.attempts || 0;
  const left = problem.maxAttempts ? Math.max(0, problem.maxAttempts - used) : null;
  const locked = closed || left === 0;
  const picked = Array.isArray(answer) ? answer : [];

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      <div
        id={promptId}
        className="sd-rich-text"
        style={{ fontSize: '0.95rem', lineHeight: 1.6 }}
        dangerouslySetInnerHTML={{ __html: problem.promptHtml }}
      />

      <fieldset disabled={locked || busy} aria-labelledby={promptId} style={PLAIN_FIELDSET}>
        {(problem.kind === 'multiple_choice' || problem.kind === 'checkbox_halves') &&
          problem.choices?.map((choice, i) => {
            const single = problem.kind === 'multiple_choice';
            const selected = single ? answer === i : picked.includes(i);
            return (
              <label key={i} style={CHOICE_STYLE(selected)}>
                <input
                  type={single ? 'radio' : 'checkbox'}
                  name={promptId}
                  checked={selected}
                  onChange={() => onAnswer(single ? i : selected ? picked.filter((x) => x !== i) : [...picked, i])}
                  style={{ width: 18, height: 18, flexShrink: 0, marginTop: 2 }}
                />
                <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.45 }}>
                  <MathText text={choice} />
                </span>
              </label>
            );
          })}

        {(problem.kind === 'numerical' || problem.kind === 'text_input') && (
          <input
            type="text"
            inputMode={problem.kind === 'numerical' ? 'decimal' : 'text'}
            aria-labelledby={promptId}
            value={String(answer ?? '')}
            onChange={(e) => onAnswer(e.target.value)}
            placeholder={problem.kind === 'numerical' ? 'Nhập một số, ví dụ 3,14' : 'Nhập câu trả lời'}
            style={{ ...FIELD_STYLE, width: '100%', maxWidth: 360 }}
          />
        )}

        {problem.kind === 'dropdown' &&
          problem.dropdownOptions?.map((dropdown, i) => (
            <label key={i} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
              <span style={{ flex: '0 1 180px' }}>{dropdown.label}</span>
              <select
                value={String(picked[i] ?? '')}
                onChange={(e) => onAnswer(problem.dropdownOptions!.map((_, j) => (j === i ? e.target.value : picked[j] ?? '')))}
                style={{ ...FIELD_STYLE, flex: '0 1 260px' }}
              >
                <option value="">Chọn đáp án</option>
                {dropdown.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </label>
          ))}

        {!['multiple_choice', 'checkbox_halves', 'numerical', 'text_input', 'dropdown'].includes(problem.kind) && (
          <textarea
            rows={4}
            aria-labelledby={promptId}
            value={String(answer ?? '')}
            onChange={(e) => onAnswer(e.target.value)}
            placeholder="Nhập bài làm. Giảng viên sẽ chấm câu này."
            style={FIELD_STYLE}
          />
        )}
      </fieldset>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          className="sd-btn-primary"
          disabled={locked || busy || !hasAnswer(problem, answer)}
          onClick={onSubmit}
        >
          {busy ? 'Đang nộp…' : used ? 'Nộp lại' : 'Nộp câu trả lời'}
        </button>
        {submission && !awaitsGrading(submission) && (
          <span className={'sd-chip ' + (submission.score >= submission.maxScore ? 'emerald' : 'amber')}>
            Điểm: {submission.score}/{submission.maxScore}
          </span>
        )}
        {left !== null && !closed && (
          <small style={{ color: '#52637a' }}>{left ? `Còn ${left} lần nộp` : 'Đã hết lượt nộp'}</small>
        )}
      </div>

      {notice ? <Notice notice={notice} /> : submission && (submission.needsGrading || submission.staffComment) && <Notice notice={gradingNotice(submission)} />}

      {problem.explanation && (staffView || problem.showAnswer === 'always') && (
        <details className="sd-explanation">
          <summary>Xem lời giải</summary>
          <div style={{ marginTop: 8, whiteSpace: 'pre-line' }}>
            <MathText text={problem.explanation} />
          </div>
        </details>
      )}

      {staffView && (
        <small style={{ color: '#52637a', overflowWrap: 'anywhere' }}>
          Mã câu hỏi: {problem.locationId} · {problem.weight} điểm
        </small>
      )}
    </div>
  );
}

export function CodeExercise({
  exercise,
  code,
  onCode,
  onSubmit,
  submission,
  notice,
  busy,
  closed,
}: Shared & { exercise: CodeRunnerData; code: string; onCode: (code: string) => void; onSubmit: () => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      <div className="sd-rich-text" style={{ lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: exercise.prompt }} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <span className="sd-chip">Ngôn ngữ: {exercise.language.toUpperCase()}</span>
        <span className="sd-chip">Điểm tối đa: {exercise.weight}</span>
      </div>
      {exercise.testCases.length > 0 && (
        <details className="sd-explanation">
          <summary>Dữ liệu kiểm tra ({exercise.testCases.length})</summary>
          <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
            {exercise.testCases.map((t) => (
              <div key={t.name} style={{ overflowWrap: 'anywhere' }}>
                <strong>{t.name}:</strong> nhập <code>{t.input}</code>, kết quả đúng là <code>{t.output}</code>
              </div>
            ))}
          </div>
        </details>
      )}
      <textarea
        rows={8}
        spellCheck={false}
        autoCapitalize="off"
        aria-label="Mã nguồn của bạn"
        disabled={closed || busy}
        value={code}
        onChange={(e) => onCode(e.target.value)}
        style={{
          fontFamily: 'JetBrains Mono, monospace',
          padding: 12,
          borderRadius: 10,
          border: '1px solid #cbd5e1',
          background: '#0f172a',
          color: '#f8fafc',
          minWidth: 0,
        }}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <button type="button" className="sd-btn-primary" disabled={closed || busy || !code.trim()} onClick={onSubmit}>
          <Send size={14} /> {busy ? 'Đang nộp…' : submission ? 'Nộp lại mã nguồn' : 'Nộp mã nguồn'}
        </button>
        <small style={{ color: '#52637a' }}>Hãy chạy thử trên máy của bạn. Giảng viên sẽ chạy và chấm bài này.</small>
      </div>
      {notice ? <Notice notice={notice} /> : submission && <Notice notice={gradingNotice(submission)} />}
    </div>
  );
}

const MAX_ESSAY = 50_000;

export function EssayExercise({
  essay,
  text,
  onText,
  onSubmit,
  onFileError,
  submission,
  notice,
  busy,
  closed,
}: Shared & {
  essay: ORAData;
  text: string;
  onText: (text: string) => void;
  onSubmit: () => void;
  onFileError: (message: string) => void;
}) {
  const scores = submission && !awaitsGrading(submission) ? submission.oraState?.staffScores : undefined;

  async function attach(file: File) {
    if (file.size > 200_000) return onFileError('Tệp quá lớn. Hãy chọn tệp văn bản dưới 200 KB.');
    try {
      const content = await file.text();
      onText((text ? text + '\n\n' : '') + `% Tệp: ${file.name}\n` + content);
    } catch {
      onFileError('Không đọc được tệp này. Hãy dán nội dung vào khung bài làm.');
    }
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
      <div className="sd-rich-text" style={{ lineHeight: 1.6 }} dangerouslySetInnerHTML={{ __html: essay.prompt }} />

      {essay.rubric.length > 0 && (
        <details className="sd-explanation" open={Boolean(scores)}>
          <summary>Tiêu chí chấm điểm</summary>
          <ul style={{ display: 'grid', gap: 8, marginTop: 8, paddingLeft: 18 }}>
            {essay.rubric.map((criterion) => {
              const highest = Math.max(0, ...criterion.options.map((o) => o.points));
              return (
                <li key={criterion.id}>
                  <strong>{criterion.name}</strong> ({scores ? `${scores[criterion.id] ?? 0}/` : 'tối đa '}
                  {highest} điểm): <MathText text={criterion.prompt} />
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {essay.allowFileUpload && !closed && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <label className="sd-btn-outline sd-file-label">
            <FileText size={14} /> Chèn tệp .tex, .txt hoặc .md
            <input
              type="file"
              accept=".tex,.txt,.md"
              className="sd-visually-hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void attach(file);
              }}
            />
          </label>
          <small style={{ color: '#52637a' }}>Nội dung tệp được chèn vào khung bài làm.</small>
        </div>
      )}
      <textarea
        rows={8}
        aria-label="Bài làm của bạn"
        disabled={closed || busy}
        maxLength={MAX_ESSAY}
        value={text}
        onChange={(e) => onText(e.target.value)}
        placeholder="Viết hoặc dán bài làm của bạn"
        style={{ ...FIELD_STYLE, padding: 12 }}
      />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <button type="button" className="sd-btn-primary" disabled={closed || busy || !text.trim()} onClick={onSubmit}>
          <Send size={14} /> {busy ? 'Đang nộp…' : submission ? 'Nộp bản mới' : 'Nộp bài tự luận'}
        </button>
        {submission && !awaitsGrading(submission) && !closed && (
          <small style={{ color: '#52637a' }}>Nộp bản mới sẽ xoá điểm cũ và chờ chấm lại.</small>
        )}
      </div>
      {notice ? <Notice notice={notice} /> : submission && <Notice notice={gradingNotice(submission)} />}
    </div>
  );
}