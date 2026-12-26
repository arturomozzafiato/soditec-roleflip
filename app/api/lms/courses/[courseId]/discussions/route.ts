import { randomUUID } from 'node:crypto';
import { currentUser, isTeacher, requireLmsStudentIdentity } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { getLMSCourse, listDiscussions, saveDiscussion } from '@/lib/lms-store';
import { AppError } from '@/lib/store';

type Ctx = { params: Promise<{ courseId: string }> };

function inBlackout(course: ReturnType<typeof getLMSCourse>): boolean {
  const now = Date.now();
  return course.advancedSettings.discussionBlackoutDates.some((b) => {
    const s = Date.parse(b.start);
    const e = Date.parse(b.end);
    return Number.isFinite(s) && Number.isFinite(e) && now >= s && now <= e;
  });
}

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireLmsStudentIdentity();
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    return {
      posts: listDiscussions(id),
      blackoutActive: inBlackout(course),
    };
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const course = getLMSCourse(id);
    const [staff, user, sessionStudentId] = await Promise.all([
      isTeacher(),
      currentUser(),
      requireLmsStudentIdentity(),
    ]);
    if (inBlackout(course) && !staff)
      throw new AppError('Chức năng thảo luận đang tạm khoá trong thời gian thi (Discussion Blackout).', 403);

    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || 'create_post');
    // Only staff may post under another name.
    const authorName =
      (staff && data.authorName ? String(data.authorName) : '') ||
      user?.name ||
      (staff ? 'Giảng viên SoDiTEC' : 'Học viên SoDiTEC');

    if (action === 'reply') {
      const postId = String(data.postId || '');
      const post = listDiscussions(id).find((p) => p.id === postId);
      if (!post) throw new AppError('Không tìm thấy chủ đề thảo luận.', 404);
      const replyBody = String(data.body || '').trim();
      if (!replyBody) throw new AppError('Vui lòng nhập nội dung phản hồi.');
      const updated = saveDiscussion({
        ...post,
        replies: [
          ...post.replies,
          {
            id: 'rep-' + randomUUID().slice(0, 8),
            authorName,
            authorRole: staff ? 'staff' : 'student',
            body: replyBody,
            createdAt: new Date().toISOString(),
          },
        ],
      });
      return { post: updated };
    }

    const title = String(data.title || '').trim();
    const content = String(data.body || '').trim();
    if (!title || !content) throw new AppError('Vui lòng nhập tiêu đề và nội dung thảo luận.');
    const created = saveDiscussion({
      id: 'disc-' + randomUUID().slice(0, 8),
      courseId: id,
      unitId: data.unitId ? String(data.unitId) : null,
      authorId: sessionStudentId,
      authorName,
      authorRole: staff ? 'staff' : 'student',
      title,
      body: content,
      createdAt: new Date().toISOString(),
      pinned: Boolean(staff && data.pinned),
      replies: [],
    });
    return { post: created };
  });
}
