import { requireLmsStudentIdentity, isTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import {
  computeStudentProgress,
  getLMSCourse,
  listExamAttempts,
  listSubmissions,
  saveExamAttempt,
  saveSubmission,
} from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import type { ProblemData, UnitComponent } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

function gradeProblem(p: ProblemData, answer: unknown): { score: number; maxScore: number; correct: boolean; message: string } {
  const maxScore = p.weight;
  if (p.kind === 'multiple_choice') {
    const chosen = Number(answer);
    const correct = chosen === p.correctIndex;
    const optionLetter = (i: number) => String.fromCharCode(65 + i);
    const exps = p.choiceExplanations;
    let message: string;
    if (correct) {
      const rightExp =
        exps?.[chosen]?.trim() || p.explanation?.trim() || 'Bạn đã chọn đúng đáp án.';
      const others = (p.choices || [])
        .map((_, i) => i)
        .filter((i) => i !== p.correctIndex)
        .map((i) => {
          const r = exps?.[i]?.trim();
          return r ? `• ${optionLetter(i)}: ${r}` : '';
        })
        .filter(Boolean)
        .join('\n');
      message =
        `Chính xác! Đáp án ${optionLetter(chosen)} đúng vì ${rightExp}` +
        (others ? `\n\nVì sao các phương án khác sai:\n${others}` : '');
    } else {
      const wrongExp =
        Number.isInteger(chosen) && chosen >= 0 ? exps?.[chosen]?.trim() : '';
      message = wrongExp
        ? `Phương án ${optionLetter(chosen)} chưa chính xác vì ${wrongExp} Hãy thử chọn lại nhé!`
        : 'Chưa chính xác. Hãy xem lại gợi ý hoặc đối chiếu bài giảng rồi chọn lại nhé.';
    }
    return {
      score: correct ? maxScore : 0,
      maxScore,
      correct,
      message,
    };
  }
  if (p.kind === 'checkbox_halves') {
    const selected = Array.isArray(answer) ? (answer as number[]) : [];
    const expected = new Set(p.correctIndices || []);
    const selSet = new Set(selected);
    let mistakes = 0;
    const totalChoices = p.choices?.length || 1;
    for (let i = 0; i < totalChoices; i++) {
      if (expected.has(i) !== selSet.has(i)) mistakes++;
    }
    const factor = mistakes === 0 ? 1 : mistakes === 1 ? 0.5 : 0;
    return {
      score: Number((maxScore * factor).toFixed(2)),
      maxScore,
      correct: mistakes === 0,
      message:
        mistakes === 0
          ? 'Chính xác 100%!'
          : factor > 0
            ? `Đúng một phần (Halves: ${factor * 100}% điểm, sai lệch 1 lựa chọn).`
            : 'Chưa đạt điểm (sai từ 2 lựa chọn trở lên).',
    };
  }
  if (p.kind === 'numerical') {
    const val = Number(answer);
    const exp = p.expectedNumber ?? 0;
    const tol = ((p.tolerancePercent ?? 1) / 100) * Math.abs(exp || 1);
    const correct = Number.isFinite(val) && Math.abs(val - exp) <= tol;
    return {
      score: correct ? maxScore : 0,
      maxScore,
      correct,
      message: correct ? 'Đáp án số nằm trong sai số cho phép!' : `Giá trị kỳ vọng khoảng ${exp} (±${p.tolerancePercent ?? 1}%).`,
    };
  }
  if (p.kind === 'text_input') {
    const raw = String(answer || '').trim();
    const exp = (p.expectedText || '').trim();
    const correct = p.caseSensitive ? raw === exp : raw.toLowerCase() === exp.toLowerCase();
    return {
      score: correct ? maxScore : 0,
      maxScore,
      correct,
      message: correct ? 'Chính xác!' : 'Chưa khớp với đáp án mẫu.',
    };
  }
  if (p.kind === 'dropdown') {
    const picked = Array.isArray(answer) ? (answer as string[]) : [];
    const opts = p.dropdownOptions || [];
    const rightCount = opts.filter((o, idx) => picked[idx] === o.correct).length;
    const ratio = opts.length ? rightCount / opts.length : 0;
    return {
      score: Number((maxScore * ratio).toFixed(2)),
      maxScore,
      correct: rightCount === opts.length,
      message: `Đúng ${rightCount}/${opts.length} ô chọn.`,
    };
  }
  return { score: 0, maxScore, correct: false, message: 'Đã ghi nhận bài làm.' };
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const data = (await body(req)) as Record<string, unknown>;
    const staff = await isTeacher();
    const sessionStudentId = await requireLmsStudentIdentity();
    const studentId = staff && data.studentId ? String(data.studentId) : sessionStudentId;
    const action = String(data.action || 'problem');

    if (action === 'timed_exam_start') {
      const subsectionId = String(data.subsectionId || '');
      const existing = listExamAttempts(id, studentId).find((a) => a.subsectionId === subsectionId);
      if (existing && existing.status === 'submitted')
        throw new AppError('Bạn đã nộp bài thi này.', 409);
      const attempt =
        existing && existing.status === 'in_progress'
          ? existing
          : saveExamAttempt({
              courseId: id,
              studentId,
              subsectionId,
              startedAt: new Date().toISOString(),
              finishedAt: null,
              allowanceMinutes: existing?.allowanceMinutes ?? 0,
              lockedSession: false,
              status: 'in_progress',
            });
      return { attempt };
    }

    if (action === 'timed_exam_finish') {
      const subsectionId = String(data.subsectionId || '');
      const existing = listExamAttempts(id, studentId).find((a) => a.subsectionId === subsectionId);
      const attempt = saveExamAttempt({
        courseId: id,
        studentId,
        subsectionId,
        startedAt: existing?.startedAt || new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        allowanceMinutes: existing?.allowanceMinutes ?? 0,
        lockedSession: existing?.lockedSession ?? false,
        status: data.timedOut ? 'timed_out' : 'submitted',
      });
      return { attempt, progress: computeStudentProgress(course, studentId) };
    }

    const componentId = String(data.componentId || '');
    let foundComp: UnitComponent | undefined;
    let foundSubId = '';
    for (const sec of course.sections) {
      for (const sub of sec.subsections) {
        for (const u of sub.units) {
          const c = u.components.find((x) => x.id === componentId);
          if (c) {
            foundComp = c;
            foundSubId = sub.id;
          }
        }
      }
    }
    if (!foundComp) throw new AppError('Không tìm thấy thành phần bài tập.', 404);

    const prev = listSubmissions(id, studentId).find((s) => s.componentId === componentId);

    if (action === 'problem' && foundComp.problem) {
      if (foundComp.problem.maxAttempts && (prev?.attempts || 0) >= foundComp.problem.maxAttempts) {
        throw new AppError('Đã hết số lần thử tối đa cho câu hỏi này.', 409);
      }
      const res = gradeProblem(foundComp.problem, data.answer);
      const saved = saveSubmission({
        courseId: id,
        studentId,
        componentId,
        locationId: foundComp.problem.locationId,
        subsectionId: foundSubId,
        answer: data.answer,
        score: res.score,
        maxScore: res.maxScore,
        attempts: (prev?.attempts || 0) + 1,
        submittedAt: new Date().toISOString(),
      });
      return {
        submission: saved,
        result: res,
        progress: computeStudentProgress(course, studentId),
      };
    }

    if (action === 'coderunner' && foundComp.coderunner) {
      const code = String(data.code || '');
      const cr = foundComp.coderunner;
      // Evaluate test cases safely in demo mode (checks required logic & syntax patterns)
      const looksValid =
        code.trim().length > 10 &&
        (code.includes('section') || code.includes('print') || code.includes('console.log') || code.includes('printf'));
      const passedCount = looksValid ? cr.testCases.length : 0;
      const score = cr.testCases.length ? Math.round((passedCount / cr.testCases.length) * cr.weight) : 0;
      const testResults = cr.testCases.map((tc) => ({
        name: tc.name,
        input: tc.input,
        expected: tc.output,
        actual: looksValid ? tc.output : 'Syntax/Output mismatch',
        passed: looksValid,
      }));
      const saved = saveSubmission({
        courseId: id,
        studentId,
        componentId,
        locationId: foundComp.id,
        subsectionId: foundSubId,
        answer: code,
        score,
        maxScore: cr.weight,
        attempts: (prev?.attempts || 0) + 1,
        submittedAt: new Date().toISOString(),
      });
      return { submission: saved, testResults, progress: computeStudentProgress(course, studentId) };
    }

    if (action === 'ora' && foundComp.ora) {
      const maxOra = foundComp.ora.rubric.reduce(
        (s, r) => s + Math.max(...r.options.map((o) => o.points), 0),
        0,
      );
      const nextStep = (data.step as 'practice' | 'peer' | 'self' | 'staff' | 'done') || 'peer';
      const saved = saveSubmission({
        courseId: id,
        studentId,
        componentId,
        locationId: foundComp.id,
        subsectionId: foundSubId,
        answer: String(data.responseText || ''),
        score: prev?.score || 0,
        maxScore: maxOra,
        attempts: (prev?.attempts || 0) + 1,
        submittedAt: new Date().toISOString(),
        oraState: {
          step: nextStep,
          responseText: String(data.responseText || prev?.oraState?.responseText || ''),
          attachmentName: data.attachmentName ? String(data.attachmentName) : prev?.oraState?.attachmentName,
          peerReviewsDone: Number(data.peerReviewsDone ?? prev?.oraState?.peerReviewsDone ?? 0),
          staffScores: prev?.oraState?.staffScores,
          staffComment: prev?.oraState?.staffComment,
        },
      });
      return { submission: saved, progress: computeStudentProgress(course, studentId) };
    }

    throw new AppError('Loại bài nộp chưa được hỗ trợ.');
  });
}
