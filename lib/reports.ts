import { stamp, type Lesson, type StudentSession, type Status, type Turn } from './types';
import { demo } from './demo';
import { latexDemo } from './latex-demo';

/** The lecturer's verdict, or Fein's. None for an answer that nobody judged. */
export function finalStatus(session: StudentSession, id: string) {
  const last = session.turns.findLast((t) => t.checkpointId === id)?.evaluation;
  return session.reviews?.[id]?.status ?? (last?.unmarked ? undefined : last?.status);
}
export function summarize(lesson: Lesson, sessions: StudentSession[]) {
  const rows = lesson.checkpoints.map((cp) => {
    const counts: Record<Status, number> = { understood: 0, developing: 0, rephrase: 0 };
    const examples = new Set<string>();
    let multiTurn = 0;
    let totalTurns = 0;
    for (const s of sessions) {
      const cpTurns = s.turns.filter((t) => t.checkpointId === cp.id);
      totalTurns += cpTurns.length;
      if (cpTurns.length >= 2) multiTurn++;
      const status = finalStatus(s, cp.id);
      if (status) counts[status]++;
      if (status && status !== 'understood' && examples.size < 2) {
        const answer = cpTurns.at(-1)?.answer;
        if (answer) examples.add(answer.length > 220 ? answer.slice(0, 217) + '…' : answer);
      }
    }
    return {
      id: cp.id,
      title: cp.title,
      at: cp.at,
      reviewStart: cp.reviewStart,
      counts,
      examples: [...examples],
      gaps: counts.developing + counts.rephrase,
      multiTurn,
      totalTurns,
    };
  });
  return {
    count: sessions.length,
    rows: rows.sort((a, b) => b.gaps - a.gaps || a.at - b.at),
    generatedAt: new Date().toISOString(),
    aiInsight: undefined as string | undefined,
  };
}
// The proposal's presentation cohort. Used only when explicitly selected by the teacher.
export function sampleCohort(): StudentSession[] {
  const examples = [
    [
      'Mình biết tổng là 30, nhưng chưa biết làm gì tiếp.',
      'Lấy tổng số trang chia đều cho 5 bạn vì mỗi bạn nhận phần bằng nhau.',
      'Số trung bình bằng tổng các giá trị chia cho số giá trị.',
    ],
    [
      'Mình nghĩ số ở giữa luôn là 8.',
      'Phải xếp từ bé đến lớn trước, khi đó số đứng giữa là 6.',
      'Trung vị là số đứng giữa dãy đã sắp xếp.',
    ],
    [
      '12 trang',
      '6 trang',
      '8 trang',
    ],
  ];
  return Array.from({ length: 25 }, (_, i) => ({
    id: 'sample-' + (i + 1),
    lessonId: demo.id,
    name: 'Học viên mẫu ' + String(i + 1).padStart(2, '0'),
    completed: demo.checkpoints.map((c) => c.id),
    finishedAt: '2026-12-01T00:00:00.000Z',
    turns: demo.checkpoints.flatMap((cp, j): Turn[] => {
      const gap = (i * 7 + j * 3) % 25 < [5, 9, 15][j];
      const status: Status = gap ? (cp.mode === 'teach' && i % 4 === 0 ? 'rephrase' : 'developing') : 'understood';
      const answer = examples[j][status === 'understood' ? 1 : status === 'developing' ? 0 : 2];
      const source = demo.segments.findLast((s) => s.end <= cp.at)!;
      const evidence = `Lời giảng ${stamp(source.start)}–${stamp(source.end)} — «${source.text}»`;
      const feedback = cp.mode === 'trap' ? 'Lỗi của Fein: ' + cp.fallacy + ' ' + cp.explanation
        : cp.mode === 'apply' ? (status === 'understood' ? 'Chính xác! ' : 'Đáp án đúng là 6 trang. ') + cp.explanation
        : status === 'understood' ? 'Bạn đã giải thích ý nghĩa của việc chia đều.'
        : 'Hãy ôn lại mối liên hệ giữa tổng số trang, số người và phần chia đều.';
      const final = {
        checkpointId: cp.id,
        answer,
        evaluation: { status, engine: 'local' as const, evidence, feedback },
      };
      return cp.mode === 'teach' ? [{
        checkpointId: cp.id, answer: 'Em sẽ cộng số trang của tất cả các bạn.',
        evaluation: { status: 'developing', engine: 'local', evidence, feedback: 'Sau khi cộng, em làm gì để mỗi bạn nhận một phần bằng nhau?' },
      }, final] : [final];
    }),
  }));
}

export function sampleCohortFor(lessonId: string): StudentSession[] {
  if (lessonId === demo.id) return sampleCohort();
  if (lessonId !== latexDemo.id) return [];
  const examples = [
    [
      'Preamble là phần gõ chữ bình thường.',
      'Preamble dùng để khai báo lớp tài liệu và gói lệnh, còn Document Environment chứa nội dung hiển thị.',
      'Một bài LaTeX có hai phần: phần đầu là Preamble để thiết lập thông số cơ bản.',
    ],
    [
      'Em nghĩ lệnh đó viết đúng rồi.',
      'Fein đảo ngược cặp ngoặc: phải viết \\documentclass[12pt]{article} với [12pt] là thiết lập trong ngoặc vuông.',
      'Đặt article vào ngoặc vuông.',
    ],
    [
      '\\documentclass[loại tài liệu]{thiết lập}',
      '\\documentclass[thiết lập]{loại tài liệu}',
      '\\documentclass[thiết lập][loại tài liệu]',
    ],
  ];
  return Array.from({ length: 20 }, (_, i) => ({
    id: 'sample-latex-' + (i + 1),
    lessonId: latexDemo.id,
    name: 'Sinh viên K71 #' + String(i + 1).padStart(2, '0'),
    completed: latexDemo.checkpoints.map((c) => c.id),
    finishedAt: '2026-12-03T00:00:00.000Z',
    turns: latexDemo.checkpoints.flatMap((cp, j): Turn[] => {
      const gap = (i * 5 + j * 3) % 20 < [4, 8, 6][j];
      const status: Status = gap ? (cp.mode === 'teach' && i % 3 === 0 ? 'rephrase' : 'developing') : 'understood';
      const answer = examples[j][status === 'understood' ? 1 : status === 'developing' ? 0 : 2];
      const source = latexDemo.segments.findLast((s) => s.end <= cp.at)!;
      const evidence = `Lời giảng ${stamp(source.start)}–${stamp(source.end)} — «${source.text}»`;
      const feedback =
        cp.mode === 'trap'
          ? 'Lỗi ban đầu: ' + cp.fallacy + ' ' + cp.explanation
          : cp.mode === 'apply'
            ? (status === 'understood' ? 'Chính xác! ' : 'Hãy đối chiếu lại ngoặc vuông [ ] và ngoặc nhọn { }. ') + cp.explanation
            : 'Bạn đã giải thích được vai trò của Preamble và Document Environment.';
      const final: Turn = {
        checkpointId: cp.id,
        answer,
        evaluation: { status, engine: 'local', evidence, feedback },
      };
      return cp.mode === 'teach'
        ? [
            {
              checkpointId: cp.id,
              answer: 'Preamble là phần đầu của file .tex.',
              evaluation: {
                status: 'developing',
                engine: 'local',
                evidence,
                feedback: 'Còn phần nằm giữa \\begin{document} và \\end{document} dùng để làm gì?',
              },
            },
            final,
          ]
        : [final];
    }),
  }));
}
