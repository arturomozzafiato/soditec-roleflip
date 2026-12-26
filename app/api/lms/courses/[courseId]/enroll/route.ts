import { currentUser, isTeacher, requireLmsStudentIdentity, requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import {
  enrollStudent,
  getEnrollment,
  getLMSCourse,
  listCourseEnrollments,
  saveEnrollment,
  saveLMSCourse,
  unenrollStudent,
} from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import type { EnrollmentTrack } from '@/lib/lms-types';

type Ctx = { params: Promise<{ courseId: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return route(async () => {
    await requireTeacher();
    const { courseId } = await params;
    return { enrollments: listCourseEnrollments(decodeURIComponent(courseId)) };
  });
}

export async function POST(req: Request, { params }: Ctx) {
  return route(async () => {
    const { courseId } = await params;
    const id = decodeURIComponent(courseId);
    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || 'enroll');
    const [user, staff] = await Promise.all([currentUser(), isTeacher()]);
    const sessionStudentId = await requireLmsStudentIdentity();
    const studentId = staff && data.studentId ? String(data.studentId) : sessionStudentId;

    const displayName =
      (staff && data.studentName ? String(data.studentName) : '') ||
      user?.name ||
      'Học viên trải nghiệm';
    const displayEmail =
      (staff && data.email ? String(data.email) : '') ||
      user?.email ||
      `${studentId.replace(/[^a-zA-Z0-9._-]/g, '-')}@guest.soditec.vn`;

    if (action === 'enroll') {
      const enrollment = enrollStudent(
        id,
        studentId,
        displayName,
        displayEmail,
        (data.track as EnrollmentTrack) || 'audit',
        false,
      );
      return { enrollment };
    }

    if (action === 'unenroll') {
      unenrollStudent(id, studentId);
      return { ok: true };
    }

    if (action === 'toggle_email') {
      const existing =
        getEnrollment(id, studentId) ||
        enrollStudent(id, studentId, displayName, displayEmail, 'audit', false);
      return { enrollment: saveEnrollment({ ...existing, emailOptIn: Boolean(data.emailOptIn) }) };
    }

    if (action === 'bookmark') {
      const existing =
        getEnrollment(id, studentId) ||
        enrollStudent(id, studentId, displayName, displayEmail, 'audit', false);
      const unitId = String(data.unitId || '');
      const set = new Set(existing.bookmarkedUnitIds);
      if (set.has(unitId)) set.delete(unitId);
      else set.add(unitId);
      return { enrollment: saveEnrollment({ ...existing, bookmarkedUnitIds: Array.from(set) }) };
    }

    if (action === 'complete_unit') {
      const existing =
        getEnrollment(id, studentId) ||
        enrollStudent(id, studentId, displayName, displayEmail, 'audit', false);
      const unitId = String(data.unitId || '');
      const set = new Set(existing.completedUnitIds);
      if (unitId) set.add(unitId);
      return { enrollment: saveEnrollment({ ...existing, completedUnitIds: Array.from(set) }) };
    }

    // Teacher-only enrollment actions
    await requireTeacher();
    if (action === 'batch_enroll') {
      const raw = String(data.mssvList || '');
      const ids = raw
        .split(/[\r\n,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!ids.length) {
        throw new AppError('Vui lòng nhập ít nhất một Mã số sinh viên (MSSV) trước khi ghi danh.');
      }
      const invalid = ids.find((mssv) => !/^[A-Za-z0-9._-]{4,24}$/.test(mssv));
      if (invalid) {
        throw new AppError(
          `Mã số sinh viên "${invalid}" không hợp lệ. Vui lòng nhập MSSV chuẩn (4–24 ký tự chữ/số, ví dụ: 202615001).`,
        );
      }
      const track = (data.track as EnrollmentTrack) || 'honor';
      const added = ids.map((mssv) =>
        enrollStudent(id, mssv, `Sinh viên ${mssv}`, `${mssv}@sis.hust.edu.vn`, track, true),
      );
      return { addedCount: added.length, enrollments: listCourseEnrollments(id) };
    }

    if (action === 'unenroll_student') {
      const targetId = String(data.studentId || '').trim();
      if (!targetId) throw new AppError('Không xác định được học viên cần xoá khỏi lớp.');
      unenrollStudent(id, targetId);
      return { ok: true, enrollments: listCourseEnrollments(id) };
    }

    if (action === 'switch_track') {
      const existing = getEnrollment(id, studentId);
      if (!existing) return { ok: false };
      return {
        enrollment: saveEnrollment({
          ...existing,
          track: (data.track as EnrollmentTrack) || 'honor',
        }),
      };
    }

    if (action === 'assign_cohort') {
      const existing = getEnrollment(id, studentId);
      if (!existing) return { ok: false };
      const cohortId = data.cohortId ? String(data.cohortId) : null;
      const course = getLMSCourse(id);
      for (const c of course.cohorts) {
        c.memberIds = c.memberIds.filter((m) => m !== studentId);
        if (cohortId && c.id === cohortId) c.memberIds.push(studentId);
      }
      saveLMSCourse(course);
      return { enrollment: saveEnrollment({ ...existing, cohortId }) };
    }

    return { ok: true };
  });
}
