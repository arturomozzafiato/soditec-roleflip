import { randomUUID } from 'node:crypto';
import { currentUser, isTeacher, requireLmsStudentIdentity } from '@/lib/auth';
import { body, field, route } from '@/lib/http';
import { learnerPost } from '@/lib/lms-course';
import { canOpenCourse, getLMSCourse, listDiscussions, saveDiscussion } from '@/lib/lms-store';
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

async function openCourse(params: Ctx['params']) {
  const { courseId } = await params;
  const course = getLMSCourse(decodeURIComponent(courseId));
  const [staff, user, studentId] = await Promise.all([isTeacher(), currentUser(), requireLmsStudentIdentity()]);
  if (!staff && !canOpenCourse(course, studentId)) throw new AppError('Không tìm thấy khoá học.', 404);
  return { course, staff, user, studentId };
}

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    const { course, staff } = await openCourse(params);
    const posts = listDiscussions(course.id);
    return { posts: staff ? posts : posts.map(learnerPost), blackoutActive: inBlackout(course) };
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { course, staff, user, studentId } = await openCourse(params);
    if (inBlackout(course) && !staff)
      throw new AppError('Chức năng thảo luận đang tạm khoá trong thời gian thi.', 403);

    const data = (await body(req)) as Record<string, unknown>;
    // Only staff may post under another name.
    const authorName =
      (staff && data.authorName ? String(data.authorName).slice(0, 80) : '') ||
      user?.name ||
      (staff ? 'Giảng viên SoDiTEC' : 'Học viên SoDiTEC');
    const authorRole = staff ? ('staff' as const) : ('student' as const);
    const createdAt = new Date().toISOString();

    if (data.action === 'reply') {
      const replyBody = field(data.body, 5000, 'nội dung phản hồi (tối đa 5.000 ký tự)');
      const post = listDiscussions(course.id).find((p) => p.id === String(data.postId || ''));
      if (!post) throw new AppError('Không tìm thấy chủ đề thảo luận.', 404);
      const updated = saveDiscussion({
        ...post,
        replies: [...post.replies, { id: 'rep-' + randomUUID().slice(0, 8), authorName, authorRole, body: replyBody, createdAt }],
      });
      return { post: staff ? updated : learnerPost(updated) };
    }

    const created = saveDiscussion({
      id: 'disc-' + randomUUID().slice(0, 8),
      courseId: course.id,
      unitId: data.unitId ? String(data.unitId).slice(0, 200) : null,
      authorId: studentId,
      authorName,
      authorRole,
      title: field(data.title, 200, 'tiêu đề (tối đa 200 ký tự)'),
      body: field(data.body, 5000, 'nội dung thảo luận (tối đa 5.000 ký tự)'),
      createdAt,
      pinned: Boolean(staff && data.pinned),
      replies: [],
    });
    return { post: staff ? created : learnerPost(created) };
  });
}