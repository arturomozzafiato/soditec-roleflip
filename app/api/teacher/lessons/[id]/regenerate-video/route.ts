import { currentUser, requireTeacher } from '@/lib/auth';
import { regenerateLessonVideoFromTranscript } from '@/lib/course-generator';
import { body, field, route, type Context } from '@/lib/http';
import { AppError, getLesson } from '@/lib/store';
import type { Segment, WhiteboardScript } from '@/lib/types';
import { parseLesson } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(req: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    const user = await currentUser();
    const { id } = await params;
    const data = (await body(req)) as Record<string, unknown>;

    const hasWhiteboard =
      data.whiteboard &&
      typeof data.whiteboard === 'object' &&
      Array.isArray((data.whiteboard as { boards?: unknown }).boards) &&
      ((data.whiteboard as { boards: unknown[] }).boards.length > 0);

    if (!hasWhiteboard && (!Array.isArray(data.segments) || !data.segments.length)) {
      throw new AppError('Danh sách đoạn lời giảng không hợp lệ.', 400);
    }

    const segments: Segment[] | undefined = Array.isArray(data.segments) && data.segments.length
      ? data.segments.map((raw, idx) => {
          const s = (raw || {}) as Record<string, unknown>;
          const text = field(s.text ?? '', 8000, `đoạn lời giảng ${idx + 1}`);
          return {
            start: Number(s.start) || idx * 8,
            end: Number(s.end) || (idx + 1) * 8,
            text,
          };
        })
      : undefined;

    if ((segments?.length ?? 0) > 600) throw new AppError('Mỗi bài có tối đa 600 đoạn lời giảng.', 400);
    const existing = getLesson(id);
    if (typeof data.revision === 'number' && data.revision !== existing.revision)
      throw new AppError('Bài học vừa được sửa ở nơi khác. Hãy mở lại bài rồi tạo lại giọng đọc.', 409);
    // Checked before voicing, which takes minutes and costs GPU time.
    const { title, description, checkpoints } = parseLesson(
      {
        ...existing,
        transcriptRenderedSignature: undefined,
        title: data.title ?? existing.title,
        description: data.description ?? existing.description,
        checkpoints: data.checkpoints ?? existing.checkpoints,
      },
      id,
    );

    const lesson = await regenerateLessonVideoFromTranscript({
      lessonId: id,
      segments,
      whiteboard: hasWhiteboard ? (data.whiteboard as WhiteboardScript) : undefined,
      allowPublished: true,
      title,
      description,
      checkpoints,
      voiceCode: typeof data.voiceCode === 'string' ? data.voiceCode : undefined,
      ownerId: user?.id || 'teacher:broadcast',
    });

    return { lesson };
  });
}
