import { notFound } from 'next/navigation';
import { isTeacher, lmsStudentIdentity, requireAuthenticatedPage } from '@/lib/auth';
import {
  computeStudentProgress,
  getEnrollment,
  getLMSCourse,
  isCoursePublic,
  listDiscussions,
  listExamAttempts,
} from '@/lib/lms-store';
import CoursewareClient from '@/components/lms/CoursewareClient';

export const dynamic = 'force-dynamic';

export default async function CoursewarePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const id = decodeURIComponent(courseId);
  await requireAuthenticatedPage('/courses/' + encodeURIComponent(id));
  let course;
  try {
    course = getLMSCourse(id);
  } catch {
    notFound();
  }
  const [teacher, studentId] = await Promise.all([isTeacher(), lmsStudentIdentity()]);
  if (!teacher && !isCoursePublic(course)) notFound();
  const enrollment = getEnrollment(id, studentId);
  const progress = computeStudentProgress(course, studentId);
  const attempts = listExamAttempts(id, studentId);
  const discussions = listDiscussions(id);

  return (
    <CoursewareClient
      course={course}
      initialEnrollment={enrollment}
      initialProgress={progress}
      initialAttempts={attempts}
      initialDiscussions={discussions}
      isTeacher={teacher}
      defaultStudentId={studentId}
    />
  );
}
