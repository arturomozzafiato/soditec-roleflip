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
    const rawNote = typeof b.note === 'string' ? b.note : '';
    const note = field(rawNote, 700, 'nhận xét của giảng viên', true);
    const session = reviewSession((await params).id, field(b.checkpointId, 90, 'mốc'), {
      status: b.status,
      note,
    });

    if (session.userId) {
      const lesson = getLesson(session.lessonId);
      createNotification({
        userId: session.userId,
        title: `Giảng viên vừa nhận xét báo cáo bài «${lesson.title}»`,
        body:
          note
            ? note.slice(0, 140)
            : b.status === 'understood'
              ? 'Giảng viên xác nhận bạn đã nắm vững mục tiêu điểm dừng này.'
              : 'Giảng viên đề xuất bạn ôn lại thêm điểm dừng này.',
        href: `/learn/${lesson.id}?session=${session.id}`,
        kind: 'teacher_review',
      });
    }

    return { session };
  });
}
