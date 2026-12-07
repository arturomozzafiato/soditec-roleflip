import { currentUser, requireTeacher } from '@/lib/auth';
import { regenerateLessonVideoFromTranscript } from '@/lib/course-generator';
import { body, route, type Context } from '@/lib/http';
import { AppError } from '@/lib/store';
import type { Checkpoint, Segment, WhiteboardScript } from '@/lib/types';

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
          const text = String(s.text || '').trim();
          if (!text) throw new AppError(`Đoạn lời giảng ${idx + 1} đang để trống.`, 400);
          return {
            start: Number(s.start) || idx * 8,
            end: Number(s.end) || (idx + 1) * 8,
            text,
          };
        })
      : undefined;

    const checkpoints = Array.isArray(data.checkpoints)
      ? (data.checkpoints as Checkpoint[])
      : undefined;

    const lesson = await regenerateLessonVideoFromTranscript({
      lessonId: id,
      segments,
      whiteboard: hasWhiteboard ? (data.whiteboard as WhiteboardScript) : undefined,
      allowPublished: true,
      title: typeof data.title === 'string' ? data.title : undefined,
      description: typeof data.description === 'string' ? data.description : undefined,
      checkpoints,
      voiceCode: typeof data.voiceCode === 'string' ? data.voiceCode : undefined,
      ownerId: user?.id || 'teacher:broadcast',
    });

    return { lesson };
  });
}
