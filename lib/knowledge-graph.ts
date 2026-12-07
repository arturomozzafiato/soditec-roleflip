import { listLMSCourses, listPublishedLMSCourses } from './lms-store';
import { listLessons } from './store';
import type { Lesson, PrerequisiteBridge } from './types';

function normVi(text: string): string {
  return text
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ConceptRule {
  concept: string;
  /** Keywords in student question / wrong answer / advanced lesson that signal needing this foundation */
  triggerPattern: RegExp;
  /** Keywords that identify the foundational lesson teaching this concept */
  providerTitlePattern: RegExp;
  /** Keywords inside a foundational lesson's segment to pinpoint exact startAt..endAt */
  segmentPattern: RegExp;
  reasonTemplate: (lessonTitle: string) => string;
}

const CONCEPT_RULES: ConceptRule[] = [
  {
    concept: 'Đệ quy & Điều kiện dừng (Base Case)',
    triggerPattern:
      /\b(de quy|base case|dieu kien dung|dieu kien co so|ngan xep|call stack|stack overflow|goi lai chinh no|bai toan con|fibonacci|quy hoach dong|memoization|cay nhi phan|bst)\b/,
    providerTitlePattern: /\b(dieu kien co so|base case|cay loi goi|de quy co ban|^bai\s*\d+\s*de quy)\b/,
    segmentPattern: /\b(dieu kien co so|dieu kien dung|call stack|thu nho|bai toan con|fibonacci)\b/,
    reasonTemplate: (title) =>
      `Để nắm chắc bước giải hiện tại, bạn cần ôn nhanh cơ chế điều kiện dừng và cây lời gọi đệ quy trong «${title}».`,
  },
  {
    concept: 'Độ phức tạp thuật toán Big-O & O(log n)',
    triggerPattern:
      /\b(big o|bich o|do phuc tap|o log n|log n|log2|o 2 n|ham mu|do phuc tap tuyen tinh|chia doi|thoi gian chay|so phep toan|suy bien|chieu cao cay)\b/,
    providerTitlePattern: /\b(do phuc tap|big o|tiem can)\b/,
    segmentPattern: /\b(big o|bich o|phep toan|chia doi|log n|ham mu)\b/,
    reasonTemplate: (title) =>
      `Đoạn nền tảng trong «${title}» giải thích trực quan vì sao chia đôi cho O(log n) còn rẽ nhánh trùng lặp gây O(2^n).`,
  },
  {
    concept: 'Cấu trúc Preamble & \\documentclass trong LaTeX',
    triggerPattern: /\b(preamble|documentclass|usepackage|begin document|cau truc file tex|khai bao goi)\b/,
    providerTitlePattern: /\b(latex|gioi thieu|cau truc)\b/,
    segmentPattern: /\b(preamble|documentclass|begin|document|khai bao)\b/,
    reasonTemplate: (title) =>
      `Ôn nhanh phần phân tách Preamble và thân tài liệu trong «${title}» để viết lệnh LaTeX không lỗi biên dịch.`,
  },
  {
    concept: 'Bản chất Số trung bình & Chia đều',
    triggerPattern: /\b(so trung binh|chia deu|tong chia|ngoai le|dot bien|lech)\b/,
    providerTitlePattern: /\b(trung binh|thong ke)\b/,
    segmentPattern: /\b(trung binh|tong|chia deu|6 trang)\b/,
    reasonTemplate: (title) =>
      `Xem lại phép chia đều tổng số liệu trong «${title}» để thấy rõ vì sao giá trị ngoại lệ kéo lệch số trung bình.`,
  },
];

function buildCourseOrderMap() {
  const courseTitleById = new Map<string, string>();
  const lessonCourseMap = new Map<string, { courseId: string; courseTitle: string; orderIdx: number }>();

  for (const course of listLMSCourses()) {
    courseTitleById.set(course.id, course.title);
    let idx = 0;
    for (const sec of course.sections) {
      for (const sub of sec.subsections) {
        for (const u of sub.units) {
          for (const comp of u.components) {
            if (comp.roleflipLessonId && !lessonCourseMap.has(comp.roleflipLessonId)) {
              lessonCourseMap.set(comp.roleflipLessonId, {
                courseId: course.id,
                courseTitle: course.title,
                orderIdx: idx++,
              });
            }
          }
        }
      }
    }
  }
  return { courseTitleById, lessonCourseMap };
}

function bestSegmentWindow(
  lesson: Lesson,
  matcher: RegExp | string[],
): { startAt: number; endAt: number; snippet: string } {
  const segs = lesson.segments;
  if (!segs.length) {
    return {
      startAt: 0,
      endAt: Math.min(40, lesson.duration),
      snippet: lesson.description || lesson.title,
    };
  }

  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < segs.length; i++) {
    const n = normVi(segs[i].text);
    let sc = 0;
    if (matcher instanceof RegExp) {
      const m = n.match(new RegExp(matcher.source, 'g'));
      sc = m ? m.length * 3 : 0;
    } else {
      for (const kw of matcher) {
        if (kw.length >= 3 && n.includes(kw)) sc += 2;
      }
    }
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = i;
    }
  }

  const safeDur = Math.max(8, Math.floor(lesson.duration || 30));
  const rawStart = Math.max(0, Math.floor(segs[bestIdx].start));
  const startAt = Math.min(rawStart, Math.max(0, safeDur - 8));
  // Expand window to ~20..45s covering adjacent segments for natural context, strictly clamped to lesson.duration
  let endIdx = bestIdx;
  while (endIdx + 1 < segs.length && segs[endIdx].end - startAt < 24) {
    endIdx++;
  }
  const endAt = Math.min(safeDur, Math.max(startAt + 7, Math.ceil(segs[endIdx].end)));
  const snippet = segs
    .slice(bestIdx, endIdx + 1)
    .map((s) => s.text.trim())
    .join(' ')
    .slice(0, 220);

  return { startAt, endAt, snippet };
}

/**
 * Find the single best foundational PrerequisiteBridge across all courses & earlier lessons
 * when a learner asks a foundational question or struggles on an advanced checkpoint.
 */
function isEligibleGraphLesson(lesson: Lesson, publicCourseIds: Set<string>): boolean {
  if (!lesson.published) return false;
  if (/^Kiểm thử lớp học\s+[0-9a-f]{4,}/i.test(lesson.title)) return false;
  if (lesson.courseId && !publicCourseIds.has(lesson.courseId)) return false;
  return true;
}

export function findPrerequisiteBridge(input: {
  currentLesson: Lesson;
  studentText: string;
  checkpointPrompt?: string;
  allowFallbackToLessonPrereq?: boolean;
}): PrerequisiteBridge | undefined {
  const publicCourseIds = new Set(listPublishedLMSCourses().map((c) => c.id));
  const published = listLessons().filter(
    (l) => l.id !== input.currentLesson.id && isEligibleGraphLesson(l, publicCourseIds),
  );
  if (!published.length) return undefined;

  const { courseTitleById, lessonCourseMap } = buildCourseOrderMap();
  const curMeta = lessonCourseMap.get(input.currentLesson.id);
  const curCourseId = input.currentLesson.courseId || curMeta?.courseId;

  const studentOnlyNorm = normVi(input.studentText);
  const queryNorm = normVi(
    input.allowFallbackToLessonPrereq
      ? `${input.studentText} ${input.checkpointPrompt || ''}`
      : input.studentText,
  );
  const lessonContextNorm = normVi(`${input.currentLesson.title} ${input.currentLesson.description}`);

  // 1. Check Curated Concept Rules against studentText/checkpoint first (or same-course lesson context if struggling)
  for (const rule of CONCEPT_RULES) {
    const explicitInStudentText = rule.triggerPattern.test(studentOnlyNorm);
    const matchesPromptOrLesson =
      Boolean(input.allowFallbackToLessonPrereq) &&
      (rule.triggerPattern.test(queryNorm) || rule.triggerPattern.test(lessonContextNorm));
    if (!explicitInStudentText && !matchesPromptOrLesson) continue;

    // Make sure currentLesson isn't ITSELF the primary foundational provider of this exact rule!
    if (rule.providerTitlePattern.test(normVi(input.currentLesson.title))) continue;

    const candidates = published.filter((cand) => {
      const candMeta = lessonCourseMap.get(cand.id);
      const candCourseId = cand.courseId || candMeta?.courseId;
      // Only allow cross-course jumps when the student EXPLICITLY mentioned that domain's concept in studentText!
      if (!explicitInStudentText && candCourseId !== curCourseId) {
        return false;
      }
      if (
        curMeta &&
        candMeta &&
        curMeta.courseId === candMeta.courseId &&
        candMeta.orderIdx > curMeta.orderIdx
      ) {
        return false;
      }
      return rule.providerTitlePattern.test(normVi(cand.title));
    });
    // Prefer same-course and earlier foundational orderIdx
    candidates.sort((a, b) => {
      const aMeta = lessonCourseMap.get(a.id);
      const bMeta = lessonCourseMap.get(b.id);
      const aSame = (a.courseId || aMeta?.courseId) === curCourseId ? 1 : 0;
      const bSame = (b.courseId || bMeta?.courseId) === curCourseId ? 1 : 0;
      if (bSame !== aSame) return bSame - aSame;
      return (aMeta?.orderIdx ?? 999) - (bMeta?.orderIdx ?? 999);
    });

    const chosen = candidates[0];
    if (chosen) {
      const win = bestSegmentWindow(chosen, rule.segmentPattern);
      const cId = chosen.courseId || lessonCourseMap.get(chosen.id)?.courseId;
      const cTitle = (cId && courseTitleById.get(cId)) || lessonCourseMap.get(chosen.id)?.courseTitle;
      return {
        concept: rule.concept,
        reason: rule.reasonTemplate(chosen.title),
        lessonId: chosen.id,
        lessonTitle: chosen.title,
        ...(cId ? { courseId: cId } : {}),
        ...(cTitle ? { courseTitle: cTitle } : {}),
        startAt: win.startAt,
        endAt: win.endAt,
        snippet: win.snippet,
      };
    }
  }

  // 2. Dynamic Intra-Course Earlier-Lesson Lexical Graph Match (strictly same course & earlier lecture!)
  if (!curCourseId) return undefined;
  const stopWords = new Set([
    'bai', 'hoc', 'giang', 'chuong', 'phan', 'cua', 'trong', 'nhu', 'the', 'nao', 'sao', 'cho', 'voi',
    'khi', 'mot', 'cac', 'nhung', 'nay', 'hay', 'giai', 'thich', 'em', 'ban', 'minh', 'fein', 'phin',
    'khong', 'chua', 'hieu', 'hoi', 've', 'la', 'gi', 'va', 'hoac', 'neu', 'thi', 'duoc', 'can',
    'tinh', 'tong', 'chia', 'bước', 'buoc', 'dung', 'theo', 'tren', 'duoi',
  ]);
  const queryTokens = Array.from(
    new Set(
      studentOnlyNorm
        .split(' ')
        .filter((w) => w.length >= 4 && !stopWords.has(w)),
    ),
  );
  if (queryTokens.length < 2) return undefined;

  let bestCandidate: { lesson: Lesson; score: number; matchedTokens: string[] } | null = null;
  for (const cand of published) {
    const candMeta = lessonCourseMap.get(cand.id);
    const candCourseId = cand.courseId || candMeta?.courseId;
    // Dynamic lexical fallback ONLY links to earlier lessons inside the SAME course (zero cross-course hallucination!)
    if (!candCourseId || candCourseId !== curCourseId) continue;
    if (curMeta && candMeta && candMeta.orderIdx >= curMeta.orderIdx) {
      continue;
    }

    const candCorpus = normVi(
      `${cand.title} ${cand.description} ${cand.segments.slice(0, 20).map((s) => s.text).join(' ')}`,
    );
    const matched = queryTokens.filter((tk) => candCorpus.includes(tk));
    if (matched.length < 2) continue;

    const titleBonus = queryTokens.filter((tk) => normVi(cand.title).includes(tk)).length * 2.5;
    const sameCourseBonus = candCourseId && candCourseId === curCourseId ? 2 : 0;
    const score = matched.length + titleBonus + sameCourseBonus;

    if (!bestCandidate || score > bestCandidate.score) {
      bestCandidate = { lesson: cand, score, matchedTokens: matched };
    }
  }

  if (bestCandidate && bestCandidate.score >= 4.5) {
    const chosen = bestCandidate.lesson;
    const win = bestSegmentWindow(chosen, bestCandidate.matchedTokens);
    const cId = chosen.courseId || lessonCourseMap.get(chosen.id)?.courseId;
    const cTitle = (cId && courseTitleById.get(cId)) || lessonCourseMap.get(chosen.id)?.courseTitle;
    return {
      concept: chosen.title.replace(/^Bài\s*\d+\s*[:.-]\s*/i, '').slice(0, 68),
      reason: `Kiến thức nền liên quan trực tiếp được giảng kỹ tại bài «${chosen.title}» — bạn có thể xem nhanh đoạn tóm tắt này rồi quay lại ngay.`,
      lessonId: chosen.id,
      lessonTitle: chosen.title,
      ...(cId ? { courseId: cId } : {}),
      ...(cTitle ? { courseTitle: cTitle } : {}),
      startAt: win.startAt,
      endAt: win.endAt,
      snippet: win.snippet,
    };
  }

  return undefined;
}

/**
 * Return the connected Knowledge Graph neighborhood of a given lesson for the sidebar map!
 */
export function getLessonKnowledgeGraph(lessonId: string): {
  prerequisites: PrerequisiteBridge[];
  unlocks: Array<{ lessonId: string; lessonTitle: string; courseTitle?: string }>;
} {
  const publicCourseIds = new Set(listPublishedLMSCourses().map((c) => c.id));
  const all = listLessons().filter((l) => isEligibleGraphLesson(l, publicCourseIds));
  const current = all.find((l) => l.id === lessonId);
  if (!current) return { prerequisites: [], unlocks: [] };

  const { courseTitleById, lessonCourseMap } = buildCourseOrderMap();
  const prerequisites: PrerequisiteBridge[] = [];
  const seenLessons = new Set<string>();

  const curCorpus = normVi(
    `${current.title} ${current.description} ${current.checkpoints.map((c) => c.prompt).join(' ')}`,
  );

  for (const rule of CONCEPT_RULES) {
    if (!rule.triggerPattern.test(curCorpus)) continue;
    if (rule.providerTitlePattern.test(normVi(current.title))) continue;
    const curMetaForRule = lessonCourseMap.get(current.id);
    const curCourseForRule = current.courseId || curMetaForRule?.courseId;
    const ruleCandidates = all
      .filter((l) => {
        if (l.id === current.id) return false;
        const m = lessonCourseMap.get(l.id);
        if (curMetaForRule && m && curMetaForRule.courseId === m.courseId && m.orderIdx > curMetaForRule.orderIdx) {
          return false;
        }
        return rule.providerTitlePattern.test(normVi(l.title));
      })
      .sort((a, b) => {
        const aM = lessonCourseMap.get(a.id);
        const bM = lessonCourseMap.get(b.id);
        const aSame = (a.courseId || aM?.courseId) === curCourseForRule ? 1 : 0;
        const bSame = (b.courseId || bM?.courseId) === curCourseForRule ? 1 : 0;
        if (bSame !== aSame) return bSame - aSame;
        return (aM?.orderIdx ?? 999) - (bM?.orderIdx ?? 999);
      });
    const found = ruleCandidates[0];
    if (found && !seenLessons.has(found.id)) {
      seenLessons.add(found.id);
      const win = bestSegmentWindow(found, rule.segmentPattern);
      const cId = found.courseId || lessonCourseMap.get(found.id)?.courseId;
      const cTitle = (cId && courseTitleById.get(cId)) || lessonCourseMap.get(found.id)?.courseTitle;
      prerequisites.push({
        concept: rule.concept,
        reason: rule.reasonTemplate(found.title),
        lessonId: found.id,
        lessonTitle: found.title,
        ...(cId ? { courseId: cId } : {}),
        ...(cTitle ? { courseTitle: cTitle } : {}),
        startAt: win.startAt,
        endAt: win.endAt,
        snippet: win.snippet,
      });
    }
  }

  // Also add immediate preceding lesson in the same course if not yet included
  const curMeta = lessonCourseMap.get(current.id);
  if (curMeta && curMeta.orderIdx > 0) {
    for (const cand of all) {
      const m = lessonCourseMap.get(cand.id);
      if (
        m &&
        m.courseId === curMeta.courseId &&
        m.orderIdx < curMeta.orderIdx &&
        m.orderIdx >= curMeta.orderIdx - 2 &&
        !seenLessons.has(cand.id)
      ) {
        seenLessons.add(cand.id);
        const win = bestSegmentWindow(cand, []);
        prerequisites.push({
          concept: 'Bài liền trước trong lộ trình',
          reason: `Bài học nền tảng phía trước trong lộ trình «${curMeta.courseTitle}».`,
          lessonId: cand.id,
          lessonTitle: cand.title,
          courseId: curMeta.courseId,
          courseTitle: curMeta.courseTitle,
          startAt: win.startAt,
          endAt: win.endAt,
          snippet: win.snippet,
        });
      }
    }
  }

  // Compute downstream lessons ("Mở khoá bài tiếp theo")
  const unlocks: Array<{ lessonId: string; lessonTitle: string; courseTitle?: string }> = [];
  for (const other of all) {
    if (other.id === current.id) continue;
    const otherCorpus = normVi(`${other.title} ${other.description}`);
    const isDirectPrereq = CONCEPT_RULES.some(
      (r) =>
        r.providerTitlePattern.test(normVi(current.title)) &&
        r.triggerPattern.test(otherCorpus) &&
        !r.providerTitlePattern.test(normVi(other.title)),
    );
    const otherMeta = lessonCourseMap.get(other.id);
    const isNextInCourse =
      curMeta && otherMeta && curMeta.courseId === otherMeta.courseId && otherMeta.orderIdx === curMeta.orderIdx + 1;

    if (isDirectPrereq || isNextInCourse) {
      const cId = other.courseId || otherMeta?.courseId;
      unlocks.push({
        lessonId: other.id,
        lessonTitle: other.title,
        courseTitle: (cId && courseTitleById.get(cId)) || otherMeta?.courseTitle,
      });
    }
  }

  return { prerequisites: prerequisites.slice(0, 4), unlocks: unlocks.slice(0, 4) };
}
