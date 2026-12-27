import { currentUser, isTeacher, requireLmsStudentIdentity, requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import {
  defaultTrack,
  enrollStudent,
  getEnrollment,
  getLMSCourse,
  listCourseEnrollments,
  saveEnrollment,
  saveLMSCourse,
  unenrollStudent,
} from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import { getUserByStudentId } from '@/lib/users';
import type { EnrollmentTrack, LMSCourse } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    return { enrollments: listCourseEnrollments(decodeURIComponent(courseId)) };
  });
}

function trackFrom(course: LMSCourse, value: unknown): EnrollmentTrack {
  const track = (value || defaultTrack(course)) as EnrollmentTrack;
  if (!course.enrollmentTracks.includes(track)) throw new AppError('Khoá học không mở hình thức ghi danh này.');
  return track;
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || 'enroll');
    const [user, staff, ownId] = await Promise.all([currentUser(), isTeacher(), requireLmsStudentIdentity()]);
    const course = getLMSCourse(id);

    const enrollMe = (track: EnrollmentTrack) =>
      enrollStudent(id, ownId, user?.name || 'Giảng viên xem thử', user?.email || '', track, staff);

    if (action === 'enroll') return { enrollment: enrollMe(trackFrom(course, data.track)) };

    if (action === 'unenroll') {
      unenrollStudent(id, ownId);
      return { ok: true };
    }

    if (action === 'toggle_email' || action === 'bookmark' || action === 'complete_unit') {
      const unitId = String(data.unitId || '');
      if (action !== 'toggle_email') {
        const exists = course.sections.some((s) => s.subsections.some((sub) => sub.units.some((u) => u.id === unitId)));
        if (!exists) throw new AppError('Không tìm thấy bài học này trong khoá học.', 404);
      }
      const mine = getEnrollment(id, ownId) || enrollMe(defaultTrack(course));
      if (action === 'toggle_email') return { enrollment: saveEnrollment({ ...mine, emailOptIn: Boolean(data.emailOptIn) }) };
      if (action === 'complete_unit') {
        return {
          enrollment: saveEnrollment({
            ...mine,
            completedUnitIds: Array.from(new Set([...mine.completedUnitIds, unitId])),
          }),
        };
      }
      const bookmarkedUnitIds = mine.bookmarkedUnitIds.includes(unitId)
        ? mine.bookmarkedUnitIds.filter((x) => x !== unitId)
        : [...mine.bookmarkedUnitIds, unitId];
      return { enrollment: saveEnrollment({ ...mine, bookmarkedUnitIds }) };
    }

    // Everything below changes other people's enrollment.
    await requireTeacher();
    const studentId = String(data.studentId || '').trim();
    const chosen = () => {
      const enrollment = getEnrollment(id, studentId);
      if (!enrollment) throw new AppError('Không tìm thấy học viên trong lớp.', 404);
      return enrollment;
    };

    if (action === 'batch_enroll') {
      const ids = Array.from(
        new Set(
          String(data.mssvList || '')
            .split(/[\s,;]+/)
            .filter(Boolean),
        ),
      );
      if (!ids.length) throw new AppError('Vui lòng nhập ít nhất một Mã số sinh viên (MSSV) trước khi ghi danh.');
      if (ids.length > 500) throw new AppError('Mỗi lần chỉ ghi danh tối đa 500 sinh viên.');
      const invalid = ids.find((mssv) => !/^[A-Za-z0-9._-]{4,24}$/.test(mssv));
      if (invalid) {
        throw new AppError(
          `Mã số sinh viên "${invalid}" không hợp lệ. Vui lòng nhập MSSV chuẩn (4–24 ký tự chữ/số, ví dụ: 202615001).`,
        );
      }
      const track = trackFrom(course, data.track);
      let addedCount = 0;
      for (const mssv of ids) {
        if (getEnrollment(id, mssv)) continue;
        const account = getUserByStudentId(mssv);
        enrollStudent(id, mssv, account?.name || `MSSV ${mssv}`, account?.email || '', track, true);
        addedCount++;
      }
      return { addedCount, alreadyEnrolled: ids.length - addedCount, enrollments: listCourseEnrollments(id) };
    }

    if (action === 'unenroll_student') {
      chosen();
      unenrollStudent(id, studentId);
      return { ok: true, enrollments: listCourseEnrollments(id) };
    }

    if (action === 'switch_track') {
      return { enrollment: saveEnrollment({ ...chosen(), track: trackFrom(course, data.track) }) };
    }

    if (action === 'assign_cohort') {
      const enrollment = chosen();
      const cohortId = data.cohortId ? String(data.cohortId) : null;
      if (cohortId && !course.cohorts.some((c) => c.id === cohortId)) throw new AppError('Không tìm thấy nhóm lớp.', 404);
      saveLMSCourse({
        ...course,
        cohorts: course.cohorts.map((c) => {
          const others = c.memberIds.filter((m) => m !== studentId);
          return { ...c, memberIds: c.id === cohortId ? [...others, studentId] : others };
        }),
      });
      return { enrollment: saveEnrollment({ ...enrollment, cohortId }) };
    }

    throw new AppError('Thao tác ghi danh không hợp lệ.');
  });
}