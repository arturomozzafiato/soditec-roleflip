import { isTeacher, requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { createLMSCourse, listLMSCourses, listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';

export async function GET(req: Request) {
  return route(async () => {
    const url = new URL(req.url);
    const studentId = url.searchParams.get('studentId') || '202614819';
    return {
      courses: (await isTeacher()) ? listLMSCourses() : listPublishedLMSCourses(),
      enrollments: listStudentEnrollments(studentId),
    };
  });
}

export async function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const data = (await body(req)) as Record<string, unknown>;
    const course = createLMSCourse({
      title: String(data.title || ''),
      org: String(data.org || 'SoDiTEC'),
      number: String(data.number || ''),
      run: String(data.run || ''),
      pacing: data.pacing === 'instructor' ? 'instructor' : 'self',
      rerunFromId: data.rerunFromId ? String(data.rerunFromId) : undefined,
    });
    return { course };
  });
}
