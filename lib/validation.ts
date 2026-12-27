import {
  computeTranscriptSignature,
  type Checkpoint,
  type GeneratedScene,
  type Lesson,
  type Segment,
  type Slide,
  type SlideVisualType,
  type VideoSource,
} from './types';
import { AppError } from './store';
import { field } from './http';
import { randomUUID } from 'node:crypto';

function number(v: unknown, max: number, label: string, min = 0) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw new AppError('Kiểm tra lại ' + label + '.');
  return v;
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new AppError('Cấu trúc bài học chưa hợp lệ.');
  return v as Record<string, unknown>;
}
export function transcript(v: unknown, duration: number): Segment[] {
  if (!Array.isArray(v) || !v.length || v.length > 10000)
    throw new AppError('Bài học cần lời giảng có mốc thời gian.');
  return v
    .map((x) => {
      const s = object(x);
      const start = number(s.start, duration, 'thời điểm bắt đầu lời giảng');
      const end = number(s.end, duration + 0.1, 'thời điểm kết thúc lời giảng');
      if (end <= start) throw new AppError('Đoạn lời giảng cần có thời lượng dương.');
      return { start, end, text: field(s.text, 8000, 'lời giảng') };
    })
    .sort((a, b) => a.start - b.start);
}
/** `seed-60s.mp3` is a silent placeholder. A lecture with it would play without a voice. */
export function requireRecordedVoice(lesson: Lesson): void {
  if (lesson.video.kind === 'whiteboard' && /\/seed-\d+s\.mp3$/i.test(lesson.video.src))
    throw new AppError('Bài chưa có giọng đọc. Hãy bấm "Tạo lại toàn bộ video" trước khi xuất bản.', 409);
}

export function parseLesson(input: Record<string, unknown>, id?: string): Lesson {
  const duration = number(input.duration, 8 * 3600, 'thời lượng video', 1);
  const v = object(input.video);
  const src = field(v.src, 500, 'nguồn video');
  const demoSrc = '/lessons/trung-binh-trung-vi.mp4';
  const validLocalMedia = /^\/api\/media\/(?:[a-f0-9-]{36}|seed-\d+s)\.(mp4|mp3|wav)$/i;
  const validCloudMedia = /^https:\/\/[\w.-]+\/.+\.(mp4|mp3|m4a|wav)(\?.*)?$/i;
  if (
    !(v.kind === 'youtube' && /^[\w-]{11}$/.test(src)) &&
    !(v.kind === 'mp4' && (src === demoSrc || /^\/lessons\/[\w-]+\.mp4$/.test(src) || validLocalMedia.test(src) || validCloudMedia.test(src))) &&
    !(v.kind === 'whiteboard' && (validLocalMedia.test(src) || validCloudMedia.test(src)))
  )
    throw new AppError('Nguồn video chưa hợp lệ.');
  const video: VideoSource = { kind: v.kind as VideoSource['kind'], src };
  const segments = transcript(input.segments, duration);
  if (!Array.isArray(input.slides) || input.slides.length > 500)
    throw new AppError('Kiểm tra lại slide.');
  const slides: Slide[] = input.slides.map((x) => {
    const s = object(x);
    return {
      at: s.at === null ? null : number(s.at, duration, 'mốc slide'),
      page: number(s.page, 500, 'trang slide', 1),
      text: field(s.text, 18000, 'nội dung slide', true),
    };
  });
  if (!Array.isArray(input.checkpoints) || input.checkpoints.length > 12)
    throw new AppError('Mỗi bài có tối đa 12 điểm dừng.');
  const checkpoints: Checkpoint[] = input.checkpoints
    .map((x) => {
      const c = object(x);
      const at = number(c.at, duration, 'vị trí điểm dừng', 0.1);
      const reviewStart = number(c.reviewStart, at - 0.01, 'điểm bắt đầu đoạn ôn');
      if (!['teach', 'trap', 'apply'].includes(String(c.mode)))
        throw new AppError('Chọn một hoạt động hợp lệ.');
      const cid = field(c.id, 90, 'mã điểm dừng');
      if (!/^[\w-]+$/.test(cid)) throw new AppError('Mã điểm dừng chưa hợp lệ.');
      const activity: Partial<Checkpoint> = {};
      if (c.mode === 'apply') {
        if (c.choices !== undefined && (!Array.isArray(c.choices) || c.choices.length > 6))
          throw new AppError('Mỗi bài toán có tối đa 6 phương án.');
        activity.choices = ((c.choices ?? []) as unknown[]).map((x) =>
          field(x, 600, 'phương án', true),
        );
        if (typeof c.correctIndex === 'number' && Number.isInteger(c.correctIndex) && c.correctIndex >= 0)
          activity.correctIndex = c.correctIndex;
        if (Array.isArray(c.choiceExplanations)) {
          const exps = c.choiceExplanations
            .slice(0, activity.choices.length)
            .map((x) => field(x ?? '', 600, 'giải thích phương án', true));
          if (exps.some((x) => x.length > 0)) {
            activity.choiceExplanations = exps;
          }
        }
        activity.explanation = field(c.explanation ?? '', 1500, 'lời giải', true);
        if (input.published === true && (
          activity.choices.length < 2 || activity.choices.some((x) => !x) ||
          new Set(activity.choices).size !== activity.choices.length ||
          activity.correctIndex === undefined || activity.correctIndex >= activity.choices.length ||
          !activity.explanation
        )) throw new AppError('Bài toán cần ít nhất hai phương án khác nhau, một đáp án đúng và lời giải.');
      }
      if (c.mode === 'trap') {
        activity.fallacy = field(c.fallacy ?? '', 300, 'tên lỗi', input.published !== true);
        activity.explanation = field(c.explanation ?? '', 1500, 'cách sửa lập luận', input.published !== true);
      }
      return {
        ...activity,
        id: cid,
        at,
        reviewStart,
        mode: c.mode as Checkpoint['mode'],
        title: field(c.title, 150, 'tên điểm dừng'),
        prompt: field(c.prompt, 1500, 'câu hỏi'),
        note: field(c.note ?? '', 600, 'ghi chú', true),
      };
    })
    .sort((a, b) => a.at - b.at);
  if (
    new Set(checkpoints.map((c) => c.at)).size !== checkpoints.length ||
    new Set(checkpoints.map((c) => c.id)).size !== checkpoints.length
  )
    throw new AppError('Mỗi điểm dừng cần có vị trí và mã riêng.');
  if (
    input.published === true &&
    (!checkpoints.length ||
      checkpoints.some(
        (c) =>
          !segments.some((s) => s.end <= c.at) &&
          !slides.some((s) => s.at !== null && s.at <= c.at && s.text.trim()),
      ))
  )
    throw new AppError('Mỗi điểm dừng đã xuất bản cần có ít nhất một đoạn lời giảng hoặc slide đã học.');
  const validVisuals: SlideVisualType[] = [
    'concept_diagram',
    'flowchart',
    'comparison_table',
    'code_walkthrough',
    'timeline',
    'formula_card',
  ];
  const generatedScenes: GeneratedScene[] | undefined = Array.isArray(input.generatedScenes)
    ? input.generatedScenes.slice(0, 30).map((raw, idx) => {
        const sc = object(raw);
        const vt = validVisuals.includes(sc.visualType as SlideVisualType)
          ? (sc.visualType as SlideVisualType)
          : 'concept_diagram';
        const items = Array.isArray(sc.items)
          ? sc.items.slice(0, 6).map((it) => {
              const itemObj = object(it);
              return {
                label: field(itemObj.label ?? 'Ý chính', 160, 'nhãn minh họa', true),
                detail: field(itemObj.detail ?? '', 400, 'chi tiết minh họa', true),
              };
            })
          : [];
        return {
          id: typeof sc.id === 'string' && sc.id ? sc.id.slice(0, 80) : `scene-${idx + 1}`,
          visualType: vt,
          badge: field(sc.badge ?? `Phần ${idx + 1}`, 120, 'nhãn phần', true),
          heading: field(sc.heading ?? `Nội dung ${idx + 1}`, 220, 'tiêu đề cảnh', true),
          subtitle: field(sc.subtitle ?? '', 360, 'phụ đề cảnh', true),
          narration: field(sc.narration ?? '', 4000, 'lời giảng cảnh', true),
          items,
          ...(typeof sc.codeOrFormula === 'string' && sc.codeOrFormula.trim()
            ? { codeOrFormula: sc.codeOrFormula.slice(0, 2000) }
            : {}),
          takeaway: field(sc.takeaway ?? '', 360, 'tóm tắt cảnh', true),
        };
      })
    : undefined;

  const whiteboard =
    input.whiteboard && typeof input.whiteboard === 'object' && Array.isArray((input.whiteboard as { boards?: unknown }).boards) &&
    JSON.stringify(input.whiteboard).length < 800_000
      ? (input.whiteboard as Lesson['whiteboard'])
      : undefined;
  const stepTimings = Array.isArray(input.stepTimings)
    ? input.stepTimings.slice(0, 600).map((raw) => {
        const st = object(raw);
        return {
          start: number(st.start, duration + 1, 'mốc đầu bước vẽ'),
          end: number(st.end, duration + 1, 'mốc cuối bước vẽ'),
        };
      })
    : undefined;
  const boardEnds = Array.isArray(input.boardEnds)
    ? input.boardEnds.slice(0, 100).map((n) => number(n, duration + 1, 'mốc cuối bảng'))
    : undefined;

  const transcriptRenderedSignature =
    typeof input.transcriptRenderedSignature === 'string' && input.transcriptRenderedSignature
      ? input.transcriptRenderedSignature.slice(0, 250_000)
      : undefined;

  if (
    input.published === true &&
    transcriptRenderedSignature &&
    computeTranscriptSignature(segments) !== transcriptRenderedSignature
  ) {
    throw new AppError(
      'Lời giảng (transcript) đã thay đổi so với video hiện tại. Vui lòng bấm "Tạo lại toàn bộ video" trước khi xuất bản.',
      409,
    );
  }

  return {
    id: id ?? randomUUID(),
    title: field(input.title, 150, 'tên bài học'),
    description: field(input.description ?? '', 800, 'mô tả', true),
    duration,
    video,
    segments,
    slides,
    checkpoints,
    published: input.published === true,
    updatedAt: new Date().toISOString(),
    revision: id ? number(input.revision, 1e8, 'phiên bản', 1) : 1,
    ...(typeof input.courseId === 'string' && input.courseId ? { courseId: input.courseId.slice(0, 140) } : {}),
    ...(typeof input.chapterTitle === 'string' && input.chapterTitle
      ? { chapterTitle: input.chapterTitle.slice(0, 180) }
      : {}),
    ...(typeof input.voiceCode === 'string' && input.voiceCode ? { voiceCode: input.voiceCode.slice(0, 100) } : {}),
    ...(generatedScenes ? { generatedScenes } : {}),
    ...(whiteboard ? { whiteboard } : {}),
    ...(stepTimings ? { stepTimings } : {}),
    ...(boardEnds ? { boardEnds } : {}),
    ...(transcriptRenderedSignature ? { transcriptRenderedSignature } : {}),
  };
}
