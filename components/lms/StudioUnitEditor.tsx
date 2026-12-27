'use client';

import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ProblemData, ProblemKind, UnitComponent } from '@/lib/lms-types';

export type LessonOption = { id: string; title: string; published: boolean };

const KIND_LABELS: Partial<Record<ProblemKind, string>> = {
  multiple_choice: 'Trắc nghiệm, một đáp án đúng',
  checkbox_halves: 'Trắc nghiệm, nhiều đáp án đúng',
  numerical: 'Trả lời bằng số',
  text_input: 'Trả lời ngắn bằng chữ',
  staff_graded: 'Tự luận, giảng viên chấm',
};

/** Changing the type keeps the question and gives the new type the fields it needs. */
export function withKind(problem: ProblemData, kind: ProblemKind): ProblemData {
  const needsChoices = kind === 'multiple_choice' || kind === 'checkbox_halves';
  const choices = problem.choices && problem.choices.length > 1 ? problem.choices : ['Phương án A', 'Phương án B'];
  return {
    ...problem,
    kind,
    ...(needsChoices ? { choices } : {}),
    ...(kind === 'multiple_choice' ? { correctIndex: problem.correctIndex ?? problem.correctIndices?.[0] ?? 0 } : {}),
    ...(kind === 'checkbox_halves' ? { correctIndices: problem.correctIndices ?? [problem.correctIndex ?? 0] } : {}),
    ...(kind === 'numerical'
      ? { expectedNumber: problem.expectedNumber ?? 0, tolerancePercent: problem.tolerancePercent ?? 1 }
      : {}),
    ...(kind === 'text_input' ? { expectedText: problem.expectedText ?? '', caseSensitive: false } : {}),
  };
}

function numberFrom(value: string, fallback: number): number {
  const n = Number(value);
  return value.trim() && Number.isFinite(n) ? n : fallback;
}

export function ProblemFields({ problem, onChange }: { problem: ProblemData; onChange: (problem: ProblemData) => void }) {
  const group = useId();
  const set = (patch: Partial<ProblemData>) => onChange({ ...problem, ...patch });
  const choices = problem.choices || [];
  const several = problem.kind === 'checkbox_halves';
  const correct = several ? problem.correctIndices || [] : [problem.correctIndex ?? 0];

  function removeChoice(index: number) {
    const shift = (i: number) => (i > index ? i - 1 : i);
    set({
      choices: choices.filter((_, i) => i !== index),
      choiceExplanations: problem.choiceExplanations?.filter((_, i) => i !== index),
      ...(several
        ? { correctIndices: correct.filter((i) => i !== index).map(shift) }
        : { correctIndex: correct[0] === index ? 0 : shift(correct[0]) }),
    });
  }

  return (
    <div className="fields" style={{ gap: 10 }}>
      <label className="field">
        Loại câu hỏi
        <select value={problem.kind} onChange={(e) => onChange(withKind(problem, e.target.value as ProblemKind))}>
          {!KIND_LABELS[problem.kind] && <option value={problem.kind}>Giữ loại hiện tại</option>}
          {Object.entries(KIND_LABELS).map(([kind, label]) => (
            <option key={kind} value={kind}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Đề bài (dùng được thẻ HTML)
        <textarea rows={3} value={problem.promptHtml} onChange={(e) => set({ promptHtml: e.target.value })} />
      </label>

      {(problem.kind === 'multiple_choice' || several) && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 8, minWidth: 0 }}>
          <legend className="fine" style={{ marginBottom: 6 }}>
            Các phương án. Đánh dấu {several ? 'mọi' : ''} phương án đúng.
          </legend>
          {choices.map((choice, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type={several ? 'checkbox' : 'radio'}
                name={group}
                aria-label={`Phương án ${i + 1} là đáp án đúng`}
                checked={correct.includes(i)}
                onChange={() =>
                  several
                    ? set({ correctIndices: correct.includes(i) ? correct.filter((x) => x !== i) : [...correct, i].sort() })
                    : set({ correctIndex: i })
                }
              />
              <input
                className="text-input"
                aria-label={`Nội dung phương án ${i + 1}`}
                style={{ flex: 1, minWidth: 0 }}
                value={choice}
                onChange={(e) => set({ choices: choices.map((c, j) => (j === i ? e.target.value : c)) })}
              />
              <button
                type="button"
                className="btn small"
                aria-label={`Xoá phương án ${i + 1}`}
                disabled={choices.length <= 2}
                onClick={() => removeChoice(i)}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn small"
            style={{ width: 'fit-content' }}
            disabled={choices.length >= 8}
            onClick={() =>
              set({
                choices: [...choices, ''],
                ...(problem.choiceExplanations ? { choiceExplanations: [...problem.choiceExplanations, ''] } : {}),
              })
            }
          >
            <Plus size={13} /> Thêm phương án
          </button>
        </fieldset>
      )}

      {problem.kind === 'numerical' && (
        <div className="field-pair">
          <label className="field">
            Đáp số
            <input
              type="number"
              step="any"
              value={problem.expectedNumber ?? 0}
              onChange={(e) => set({ expectedNumber: numberFrom(e.target.value, 0) })}
            />
          </label>
          <label className="field">
            Sai số cho phép (%)
            <input
              type="number"
              min={0}
              step="any"
              value={problem.tolerancePercent ?? 1}
              onChange={(e) => set({ tolerancePercent: Math.max(0, numberFrom(e.target.value, 0)) })}
            />
          </label>
        </div>
      )}

      {problem.kind === 'text_input' && (
        <label className="field">
          Đáp án đúng
          <input value={problem.expectedText ?? ''} onChange={(e) => set({ expectedText: e.target.value })} />
        </label>
      )}

      <div className="field-pair">
        <label className="field">
          Điểm
          <input
            type="number"
            min={0}
            step="any"
            value={problem.weight}
            onChange={(e) => set({ weight: Math.max(0, numberFrom(e.target.value, 0)) })}
          />
        </label>
        <label className="field">
          Số lần nộp tối đa (để trống nếu không giới hạn)
          <input
            type="number"
            min={1}
            value={problem.maxAttempts ?? ''}
            onChange={(e) =>
              set({ maxAttempts: e.target.value.trim() ? Math.max(1, Math.round(numberFrom(e.target.value, 1))) : null })
            }
          />
        </label>
      </div>
      <label className="field">
        Lời giải
        <textarea rows={2} value={problem.explanation ?? ''} onChange={(e) => set({ explanation: e.target.value })} />
      </label>
      <label className="field">
        Khi nào học viên xem được lời giải
        <select
          value={problem.showAnswer === 'always' ? 'always' : 'never'}
          onChange={(e) => set({ showAnswer: e.target.value as ProblemData['showAnswer'] })}
        >
          <option value="always">Bất cứ lúc nào</option>
          <option value="never">Không hiển thị</option>
        </select>
      </label>
    </div>
  );
}

export function ComponentFields({
  component,
  lessons,
  onChange,
}: {
  component: UnitComponent;
  lessons: LessonOption[];
  onChange: (component: UnitComponent) => void;
}) {
  const set = (patch: Partial<UnitComponent>) => onChange({ ...component, ...patch });
  const known = lessons.some((l) => l.id === component.roleflipLessonId);
  return (
    <div className="fields" style={{ gap: 10 }}>
      <label className="field">
        Tên hiển thị
        <input value={component.title} onChange={(e) => set({ title: e.target.value })} />
      </label>
      {component.type === 'html' && (
        <label className="field">
          Nội dung (HTML)
          <textarea rows={8} value={component.html ?? ''} onChange={(e) => set({ html: e.target.value })} />
        </label>
      )}
      {component.type === 'roleflip' && (
        <label className="field">
          Bài giảng cùng Fein
          <select value={component.roleflipLessonId ?? ''} onChange={(e) => set({ roleflipLessonId: e.target.value || undefined })}>
            <option value="">Chọn bài giảng</option>
            {component.roleflipLessonId && !known && (
              <option value={component.roleflipLessonId}>Bài giảng đã bị xoá</option>
            )}
            {lessons.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title}
                {l.published ? '' : ' (chưa xuất bản)'}
              </option>
            ))}
          </select>
        </label>
      )}
      {['pdf', 'video', 'audio'].includes(component.type) && (
        <label className="field">
          Đường dẫn tệp
          <input type="url" value={component.url ?? ''} onChange={(e) => set({ url: e.target.value })} />
        </label>
      )}
      {component.problem && <ProblemFields problem={component.problem} onChange={(problem) => set({ problem })} />}
    </div>
  );
}