import { notFound, redirect } from 'next/navigation';
import { currentUser, isTeacher, lmsStudentIdentity, requireAuthenticatedPage } from '@/lib/auth';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { learnerCourse, learnerPost } from '@/lib/lms-course';
import {
  canOpenCourse,
  computeStudentProgress,
  getEnrollment,
  getLMSCourse,
  isCoursePublic,
  listDiscussions,
  listExamAttempts,
} from '@/lib/lms-store';
import CoursewareClient from '@/components/lms/CoursewareClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ courseId: string }> }) {
  try {
    await restoreDatabaseFromR2IfNeeded();
    const course = getLMSCourse(decodeURIComponent((await params).courseId));
    return { title: isCoursePublic(course) ? course.title : 'Khoá học' };
  } catch {
    return { title: 'Khoá học' };
  }
}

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
  const [teacher, studentId, user] = await Promise.all([isTeacher(), lmsStudentIdentity(), currentUser()]);
  if (!teacher && !isCoursePublic(course)) notFound();
  // The introduction page explains that this course is by invitation.
  if (!teacher && !canOpenCourse(course, studentId)) redirect('/courses/' + encodeURIComponent(id) + '/about');
  const enrollment = getEnrollment(id, studentId);
  const progress = computeStudentProgress(course, studentId);
  const attempts = listExamAttempts(id, studentId);
  const discussions = listDiscussions(id);

  return (
    <CoursewareClient
      course={teacher ? course : learnerCourse(course, attempts)}
      initialEnrollment={enrollment}
      initialProgress={progress}
      initialAttempts={attempts}
      initialDiscussions={teacher ? discussions : discussions.map(learnerPost)}
      isTeacher={teacher}
      studentName={user?.name || 'Giảng viên xem thử'}
      serverNow={Date.now()}
    />
  );
}
