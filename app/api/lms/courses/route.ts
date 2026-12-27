import { isTeacher, lmsStudentIdentity, requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { courseCard } from '@/lib/lms-course';
import { createLMSCourse, listLMSCourses, listPublishedLMSCourses, listStudentEnrollments } from '@/lib/lms-store';

export async function GET(req: Request) {
  return route(async () => {
    const url = new URL(req.url);
    const teacher = await isTeacher();
    const studentId = (teacher && url.searchParams.get('studentId')) || (await lmsStudentIdentity());
    return {
      courses: teacher ? listLMSCourses() : listPublishedLMSCourses().map(courseCard),
      enrollments: studentId ? listStudentEnrollments(studentId) : [],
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
