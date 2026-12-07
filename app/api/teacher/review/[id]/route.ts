import { requireTeacher } from '@/lib/auth';
import { body, route, type Context, field } from '@/lib/http';
import { reviewSession, getLesson, AppError } from '@/lib/store';
import { createNotification } from '@/lib/users';

export function POST(req: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    const b = await body(req);
    if (!['understood', 'developing', 'rephrase'].includes(b.status))
      throw new AppError('Chọn nhận xét hợp lệ.');
    const note = field(b.note, 700, 'nhận xét của giảng viên');
    const session = reviewSession((await params).id, field(b.checkpointId, 90, 'mốc'), {
      status: b.status,
      note,
    });

    if (session.userId) {
      const lesson = getLesson(session.lessonId);
      createNotification({
        userId: session.userId,
        title: `Giảng viên vừa nhận xét báo cáo bài «${lesson.title}»`,
        body: note.slice(0, 140),
        href: `/learn/${lesson.id}?session=${session.id}`,
        kind: 'teacher_review',
      });
    }

    return { session };
  });
}
