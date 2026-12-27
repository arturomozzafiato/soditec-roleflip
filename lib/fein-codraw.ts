import { randomUUID } from 'node:crypto';
import type {
  Checkpoint,
  FeinBoardAnnotation,
  FeinCoDrawSketch,
  Lesson,
  WhiteboardStep,
} from './types';

function normTokens(text: string): string[] {
  return (
    text
      .toLocaleLowerCase('vi')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/đ/g, 'd')
      .match(/[a-z0-9]{2,}/g) ?? []
  );
}

function compactPhrase(text: string, maxChars = 104): string {
  const cleaned = text
    .replace(/^Lời giảng\s+[\d:–-]+\s*—\s*«?/i, '')
    .replace(/^Slide\s+\d+\s*·\s*[\d:]+\s*—\s*«?/i, '')
    .replace(/[»"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars).replace(/\s+\S*$/, '') + '…';
}

function splitSentences(text: string): string[] {
  // Only a mark followed by a space ends a sentence: "3.5" and "f(x)=2.x" stay whole.
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 6);
}

function areSimilarPhrases(a: string, b: string): boolean {
  const ta = normTokens(a);
  const tb = normTokens(b);
  if (!ta.length || !tb.length) return false;
  const setA = new Set(ta);
  const overlap = tb.filter((w) => setA.has(w)).length;
  return overlap / Math.min(ta.length, tb.length) >= 0.72;
}

function findCurrentBoardAnnotations(
  lesson: Lesson,
  at: number,
  trigger: 'help' | 'mistake',
  queryText: string,
): FeinBoardAnnotation[] {
  const wb = lesson.whiteboard;
  if (!wb?.boards.length) return [];

  let boardIdx = 0;
  if (lesson.boardEnds?.length === wb.boards.length) {
    const found = lesson.boardEnds.findIndex((end) => at <= end + 0.08);
    boardIdx = found >= 0 ? found : wb.boards.length - 1;
  } else {
    const ratio = Math.max(0, Math.min(0.999, at / Math.max(1, lesson.duration)));
    boardIdx = Math.floor(ratio * wb.boards.length);
  }

  const board = wb.boards[boardIdx];
  if (!board) return [];

  const qSet = new Set(normTokens(queryText));
  const drawableSteps = board.steps
    .map((s) => s.action)
    .filter((a) => ['write', 'node', 'left', 'right', 'code'].includes(a.type) && a.text?.trim());

  if (!drawableSteps.length) return [];

  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < drawableSteps.length; i++) {
    const tks = normTokens(drawableSteps[i].text || '');
    const overlap = tks.filter((w) => qSet.has(w)).length;
    if (overlap > bestScore) {
      bestScore = overlap;
      bestIdx = i;
    }
  }

  // Circling an unrelated line would mislead the learner.
  if (bestScore <= 0) return [];

  const chosenText = drawableSteps[bestIdx]?.text?.trim() || '';
  const annotations: FeinBoardAnnotation[] = [
    {
      kind: trigger === 'mistake' ? 'circle' : 'highlight',
      targetIndex: bestIdx,
      matchText: chosenText.slice(0, 80),
      label:
        trigger === 'mistake'
          ? `Fein khoanh đỏ bước trọng tâm trên bảng: «${compactPhrase(chosenText || board.title, 76)}»`
          : `Fein đánh dấu trực tiếp ý bạn hỏi: «${compactPhrase(chosenText || board.title, 76)}»`,
    },
  ];
  return annotations;
}

/**
 * Builds Fein's live 60fps Co-Drawing sketch + red/gold board marker annotations
 * whenever a student clicks "Không hiểu? Hỏi Fein ngay" or makes a mistake / needs scaffolding.
 * Strictly spoiler-safe: never writes secret MCQ keys or unreleased trap fallacy names.
 */
export function buildFeinCoDrawSketch(input: {
  lesson: Lesson;
  at: number;
  trigger: 'help' | 'mistake';
  userText: string;
  feinReply: string;
  evidenceText?: string;
  checkpoint?: Checkpoint;
  roteSuspected?: boolean;
}): FeinCoDrawSketch {
  const { lesson, at, trigger, userText, feinReply, evidenceText, checkpoint, roteSuspected } = input;
  const annotations = findCurrentBoardAnnotations(
    lesson,
    at,
    trigger,
    `${userText} ${feinReply} ${evidenceText || ''}`,
  );

  const replySentences = splitSentences(feinReply);
  const evidenceClean = compactPhrase(evidenceText || lesson.description || lesson.title, 106);

  // Case 1: Mistake / Rote / Trap misconception -> Side-by-side Compare Board ("Chỗ cần rà soát" vs "Hướng suy luận đúng")
  if (trigger === 'mistake' && (roteSuspected || checkpoint?.mode === 'trap' || checkpoint?.mode === 'apply')) {
    const leftDetail = roteSuspected
      ? 'Đang lặp lại nguyên văn câu chữ trong bài giảng mà chưa diễn đạt bằng lời riêng hoặc ví dụ cụ thể.'
      : checkpoint?.mode === 'apply'
        ? `Phương án bạn vừa chọn: «${compactPhrase(userText, 78)}» — chưa khớp với quy tắc biến đổi vừa học.`
        : `Giả định cần kiểm tra lại: «${compactPhrase(userText, 82)}»`;

    const rightPrimary = roteSuspected
      ? '1. Tạm gấp nguyên văn lời giảng, tự tóm tắt quy luật cốt lõi bằng câu chữ tự nhiên của bạn.'
      : compactPhrase(replySentences[0] || 'Đối chiếu lại điều kiện gốc trên bảng trắng.', 104);
    const rightSecondaryCandidate = replySentences[1] || evidenceClean;
    const rightSecondary = roteSuspected
      ? '2. Tự chọn 1 ví dụ số nhỏ mới (như n = 3 hoặc 4) và giải thích từng bước tính ra kết quả.'
      : areSimilarPhrases(rightPrimary, rightSecondaryCandidate)
        ? 'Áp dụng thử với kích thước nhỏ (ví dụ n = 1, 2, 4) để tự kiểm chứng kết quả.'
        : compactPhrase(rightSecondaryCandidate, 104);

    const steps: WhiteboardStep[] = [
      {
        narration: replySentences[0] || feinReply,
        action: { type: 'left', text: leftDetail },
      },
      {
        narration: replySentences[0] || feinReply,
        action: { type: 'right', text: rightPrimary },
      },
      {
        narration: replySentences[1] || feinReply,
        action: { type: 'right', text: rightSecondary },
      },
      {
        narration: feinReply,
        action: {
          type: 'note',
          target: 1,
          text: roteSuspected
            ? 'Mẹo vượt điểm dừng: Diễn đạt lại theo ý hiểu riêng + nêu 1 ví dụ số nhỏ của bạn.'
            : 'Mẹo gỡ rối: Đối chiếu công thức trên bảng chính rồi thử lại phương án phù hợp.',
        },
      },
    ];

    return {
      id: 'sketch-' + randomUUID().slice(0, 8),
      trigger,
      title: roteSuspected
        ? 'Sơ đồ Fein vẽ: Tự diễn đạt bản chất thay vì học thuộc'
        : `Sơ đồ Fein vẽ gỡ rối · ${compactPhrase(checkpoint?.title || lesson.title, 52)}`,
      layout: 'compare',
      steps,
      annotations,
    };
  }

  // Case 2: On-demand Help or Socratic Teach scaffolding -> 3 Spacious Vertical Steps + Takeaway Strip (Zero Overlap!)
  const step1 =
    trigger === 'help'
      ? `1. Vấn đề bạn đang hỏi: ${compactPhrase(userText, 88)}`
      : `1. Trọng tâm cần giải thích: ${compactPhrase(checkpoint?.title || lesson.title, 84)}`;

  const rawStep2 = evidenceClean || replySentences[0] || lesson.description || lesson.title;
  const step2 = `2. Căn cứ trong bài giảng: ${compactPhrase(rawStep2, 88)}`;

  let rawStep3 =
    replySentences.find((s) => !areSimilarPhrases(s, rawStep2)) ||
    replySentences[1] ||
    replySentences[0] ||
    'Hãy thử thay một bộ số nhỏ cụ thể để thấy rõ quy luật biến đổi.';
  if (areSimilarPhrases(rawStep3, rawStep2)) {
    rawStep3 = 'Thử kiểm chứng bằng một ví dụ nhỏ (như n = 3 hoặc 4 phần tử) để nắm chắc bản chất.';
  }
  const step3 = `3. Gợi ý của Fein: ${compactPhrase(rawStep3, 90)}`;

  const takeaway =
    trigger === 'help'
      ? 'Bấm «Đã hiểu · Xem tiếp» khi bạn đã nắm rõ sơ đồ, hoặc hỏi tiếp ngay bên phải.'
      : 'Hãy giải thích lại bằng lời của riêng bạn kèm một ví dụ nhỏ để vượt qua điểm dừng!';

  const steps: WhiteboardStep[] = [
    { narration: userText, action: { type: 'node', text: step1 } },
    { narration: rawStep2, action: { type: 'node', text: step2 } },
    { narration: rawStep3, action: { type: 'node', text: step3 } },
    { narration: feinReply, action: { type: 'circle', target: 1 } },
    { narration: takeaway, action: { type: 'note', target: 2, text: takeaway } },
  ];

  return {
    id: 'sketch-' + randomUUID().slice(0, 8),
    trigger,
    title:
      trigger === 'help'
        ? `Sơ đồ Fein vẽ giải thích · ${compactPhrase(lesson.title, 48)}`
        : `Sơ đồ Fein vẽ gợi ý · ${compactPhrase(checkpoint?.title || lesson.title, 48)}`,
    layout: 'flow',
    steps,
    annotations,
  };
}
