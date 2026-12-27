'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Award,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  FileDown,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { awaitsGrading, findComponent, isAutoGraded } from '@/lib/lms-grading';
import type { LMSCourse, LMSEnrollment, ProblemSubmissionRecord, TimedExamAttempt } from '@/lib/lms-types';

type StudentRow = {
  enrollment: LMSEnrollment;
  progress: { overallPercent: number; passed: boolean };
};

type CourseSummaryOption = {
  id: string;
  number: string;
  title: string;
  run: string;
};

const EXAM_STATUS_LABELS: Record<string, string> = {
  in_progress: 'Đang làm bài',
  submitted: 'Đã nộp bài',
  reset: 'Chưa bắt đầu',
  timed_out: 'Hết giờ làm bài',
};

/** Quotes a value for a spreadsheet. A leading = + - @ would otherwise run as a formula. */
function csvCell(value: string | number): string {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""')}"`;
}

function dayInVietnam(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
}

function formatStudentLabel(studentId: string, studentName?: string) {
  if (studentId.startsWith('guest:') || studentId.startsWith('guest-')) {
    return studentName && !studentName.includes('guest') ? studentName : 'Học viên trải nghiệm';
  }
  return studentName || `MSSV ${studentId}`;
}

export default function InstructorClient({
  course,
  allCourses,
  initialStudents,
  initialAttempts,
  initialSubmissions,
}: {
  course: LMSCourse;
  allCourses: CourseSummaryOption[];
  initialStudents: StudentRow[];
  initialAttempts: TimedExamAttempt[];
  initialSubmissions: ProblemSubmissionRecord[];
}) {
  const router = useRouter();
  const [students, setStudents] = useState(initialStudents);
  const [attempts, setAttempts] = useState(initialAttempts);
  const [submissions, setSubmissions] = useState(initialSubmissions);
  const [mssvBatch, setMssvBatch] = useState('');

  const courseProblems = useMemo(
    () =>
      course.sections.flatMap((sec) =>
        sec.subsections.flatMap((sub) =>
          sub.units.flatMap((u) =>
            u.components
              .filter((c) => c.type === 'problem' && c.problem && isAutoGraded(c.problem))
              .map((c) => ({
                locationId: c.problem!.locationId,
                label: `${sub.title} — ${c.title}`,
              })),
          ),
        ),
      ),
    [course],
  );

  const allSubsections = useMemo(
    () =>
      course.sections.flatMap((sec) =>
        sec.subsections.map((sub) => ({
          id: sub.id,
          title: `${sec.title} · ${sub.title}`,
          shortTitle: sub.title,
          timed: Boolean(sub.timedExamMinutes),
          hasAssessment: sub.units.some((u) => u.components.some((c) => c.type === 'problem')),
        })),
      ),
    [course],
  );

  const defaultExportSubId =
    allSubsections.find((s) => s.hasAssessment)?.id || allSubsections[0]?.id || 'all';
  const timedSubsections = allSubsections.filter((s) => s.timed);

  const [rescoreLoc, setRescoreLoc] = useState(courseProblems[0]?.locationId || '');
  const [exportSubId, setExportSubId] = useState(defaultExportSubId);
  const [ehustJson, setEhustJson] = useState('');
  const [examStudentId, setExamStudentId] = useState(initialStudents[0]?.enrollment.studentId || '');
  const [examSubsectionId, setExamSubsectionId] = useState(timedSubsections[0]?.id || '');
  const [extraMinutes, setExtraMinutes] = useState('15');
  const [dueSubsectionId, setDueSubsectionId] = useState(allSubsections[0]?.id || '');
  const [newDueDate, setNewDueDate] = useState(() => dayInVietnam(7));
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { scores: Record<string, string>; comment: string }>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'roster' | 'grades' | 'exams' | 'export'>('roster');
  const [studentQuery, setStudentQuery] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmBulkCert, setConfirmBulkCert] = useState(false);
  const [expandedOraKeys, setExpandedOraKeys] = useState<Record<string, boolean>>({});
  const [copiedJson, setCopiedJson] = useState(false);

  const api = '/api/lms/courses/' + encodeURIComponent(course.id);

  /** Sends one change and reports the outcome. Returns null when it did not go through. */
  async function send(
    path: '/enroll' | '/instructor',
    payload: Record<string, unknown>,
    done: (data: any) => string,
  ): Promise<any> {
    if (busy) return null;
    setBusy(true);
    setErrorMsg('');
    setMsg('');
    try {
      const res = await fetch(api + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Không thể thực hiện thao tác này. Hãy thử lại.');
        return null;
      }
      setMsg(done(data));
      return data;
    } catch {
      setErrorMsg('Mất kết nối tới máy chủ. Hãy kiểm tra mạng rồi thử lại.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function refreshClassData() {
    const refreshed = await fetch(api + '/instructor').catch(() => null);
    if (!refreshed?.ok) return setErrorMsg('Đã lưu thay đổi nhưng chưa tải lại được danh sách. Hãy tải lại trang.');
    const full = await refreshed.json();
    setStudents(full.studentSummaries);
    setAttempts(full.examAttempts);
    setSubmissions(full.submissions);
    if (!examStudentId) setExamStudentId(full.studentSummaries[0]?.enrollment.studentId || '');
  }

  async function batchEnroll() {
    if (!mssvBatch.trim()) {
      setMsg('');
      setErrorMsg('Vui lòng nhập ít nhất một Mã số sinh viên (MSSV) trước khi ghi danh.');
      return;
    }
    const data = await send(
      '/enroll',
      { action: 'batch_enroll', mssvList: mssvBatch },
      (d) =>
        `Đã thêm ${d.addedCount} sinh viên vào học phần ${course.number}.` +
        (d.alreadyEnrolled ? ` ${d.alreadyEnrolled} sinh viên đã có trong lớp từ trước.` : ''),
    );
    if (!data) return;
    setMssvBatch('');
    await refreshClassData();
  }

  async function removeStudent(studentId: string, label: string) {
    const data = await send('/enroll', { action: 'unenroll_student', studentId }, () => `Đã xoá ${label} khỏi danh sách lớp.`);
    if (!data) return;
    const remaining = students.filter((s) => s.enrollment.studentId !== studentId);
    setStudents(remaining);
    if (examStudentId === studentId) setExamStudentId(remaining[0]?.enrollment.studentId || '');
  }

  async function switchTrack(enrollment: LMSEnrollment) {
    const track = enrollment.track === 'audit' ? 'honor' : 'audit';
    const label = track === 'honor' ? 'Hệ Chứng nhận' : 'Hệ Dự thính';
    const data = await send(
      '/enroll',
      { action: 'switch_track', studentId: enrollment.studentId, track },
      () => `Đã chuyển ${formatStudentLabel(enrollment.studentId, enrollment.studentName)} sang ${label}.`,
    );
    if (!data) return;
    setStudents((prev) =>
      prev.map((s) =>
        s.enrollment.studentId === enrollment.studentId ? { ...s, enrollment: { ...s.enrollment, track } } : s,
      ),
    );
  }

  async function changeExam(action: 'exam_allowance' | 'exam_reset', done: string) {
    const data = await send(
      '/instructor',
      { action, studentId: examStudentId, subsectionId: examSubsectionId, minutes: Number(extraMinutes) },
      () => done,
    );
    // Resetting also removes the answers of the old sitting, so grades change too.
    if (data) await refreshClassData();
  }

  async function rescore(mode: 'all' | 'improve_only') {
    const question = courseProblems.find((p) => p.locationId === rescoreLoc)?.label || '';
    const effect = mode === 'all' ? 'Điểm có thể tăng hoặc giảm.' : 'Chỉ cập nhật bài có điểm tăng.';
    if (!window.confirm(`Chấm lại «${question}» theo đáp án hiện tại cho cả lớp? ${effect}`)) return;
    const data = await send('/instructor', { action: 'rescore_problem', locationId: rescoreLoc, mode }, (d) =>
      d.matchedCount
        ? `Đã chấm lại ${d.matchedCount} bài nộp, ${d.updatedCount} bài đổi điểm.`
        : 'Câu hỏi này chưa có bài nộp nào.',
    );
    if (data) await refreshClassData();
  }

  async function saveGrade(submission: ProblemSubmissionRecord, scores: Record<string, string>, comment: string, label: string) {
    const isOra = Boolean(findComponent(course, (c) => c.id === submission.componentId)?.component.ora);
    const numbers = Object.fromEntries(
      Object.entries(scores)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => [k, Number(v.replace(',', '.'))]),
    );
    const data = await send(
      '/instructor',
      {
        action: 'staff_grade',
        studentId: submission.studentId,
        componentId: submission.componentId,
        staffComment: comment,
        ...(isOra ? { staffScores: numbers } : { score: numbers.score ?? null }),
      },
      (d) => `Đã lưu điểm ${d.submission.score}/${d.submission.maxScore} cho ${label}.`,
    );
    if (data) await refreshClassData();
  }

  function exportGradeCSV() {
    const header = 'MSSV,HoTen,Email,HeDaoTao,DiemTongKet,TrangThai\n';
    const rows = students
      .map(({ enrollment: e, progress }) =>
        [
          e.studentId,
          formatStudentLabel(e.studentId, e.studentName),
          e.email,
          e.track === 'audit' ? 'DuThinh' : 'ChungNhan',
          `${progress.overallPercent}%`,
          progress.passed ? 'DAT' : 'CHUA_DAT',
        ]
          .map(csvCell)
          .join(','),
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${course.number}-bang-diem-utf8.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const eligibleCount = students.filter(
    (s) => s.enrollment.track !== 'audit' && s.progress.passed && !s.enrollment.certificateIssuedAt,
  ).length;

  // Score histogram buckets (0-25, 26-50, 51-75, 76-100)
  const buckets = [0, 0, 0, 0];
  for (const s of students) {
    const p = s.progress.overallPercent;
    if (p <= 25) buckets[0]++;
    else if (p <= 50) buckets[1]++;
    else if (p <= 75) buckets[2]++;
    else buckets[3]++;
  }

  // Work that needs a person: essays, code and open questions. Ungraded ones come first.
  const manualSubs = submissions
    .flatMap((s) => {
      const component = findComponent(course, (c) => c.id === s.componentId)?.component;
      const manual = component && (component.ora || component.coderunner || (component.problem && !isAutoGraded(component.problem)));
      return manual ? [{ submission: s, component }] : [];
    })
    .sort((a, b) => Number(awaitsGrading(b.submission)) - Number(awaitsGrading(a.submission)));
  const waitingCount = manualSubs.filter((s) => awaitsGrading(s.submission)).length;
  const selectedStudentObj = students.find((s) => s.enrollment.studentId === examStudentId);
  const selectedStudentLabel = selectedStudentObj
    ? formatStudentLabel(selectedStudentObj.enrollment.studentId, selectedStudentObj.enrollment.studentName)
    : examStudentId
      ? formatStudentLabel(examStudentId)
      : '';

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* Full Course Selector Bar */}
      <div className="panel split" style={{ padding: '14px 18px', gap: 12 }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            fontWeight: 600,
            fontSize: '0.88rem',
            minWidth: 0,
            flex: 1,
          }}
        >
          <Layers size={18} color="#1267d6" />
          <span>Chọn học phần quản lý ({allCourses.length}):</span>
          <select
            aria-label="Chọn học phần quản lý lớp"
            value={course.id}
            onChange={(e) =>
              router.push('/teacher/instructor?courseId=' + encodeURIComponent(e.target.value))
            }
            style={{
              minWidth: 0,
              maxWidth: '100%',
              flex: '1 1 260px',
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid rgba(11,59,102,0.16)',
              fontWeight: 600,
            }}
          >
            {allCourses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} ({c.number} · {c.run})
              </option>
            ))}
          </select>
        </label>
      </div>

      {errorMsg && (
        <p className="error" role="alert">
          {errorMsg}
        </p>
      )}
      {msg && <p className="notice" role="status">{msg}</p>}

      {/* 4 Clean Instructor Workspace Tabs */}
      <div className="tabs" role="tablist" aria-label="Phân khu quản lý lớp học">
        {(
          [
            ['roster', `Danh sách lớp (${students.length})`],
            ['grades', 'Phổ điểm & Chấm lại'],
            ['exams', waitingCount ? `Thi & Chấm bài (${waitingCount} chờ chấm)` : 'Thi & Chấm bài'],
            ['export', 'Chứng chỉ & Xuất eHUST'],
          ] as Array<['roster' | 'grades' | 'exams' | 'export', string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-fein-tab={key}
            className="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Batch Enrollment & Roster */}
      {activeTab === 'roster' && (
      <div className="two-col">
        <section className="panel fields" style={{ minWidth: 0 }}>
          <div className="split" style={{ flexWrap: 'wrap' }}>
            <h2>Danh sách lớp ({students.length} học viên)</h2>
            <button
              type="button"
              className="btn small"
              disabled={students.length === 0}
              onClick={exportGradeCSV}
            >
              <Download size={14} /> Xuất bảng điểm CSV (UTF-8)
            </button>
          </div>
          {students.length > 0 && (
            <label className="studio-search" style={{ width: '100%', maxWidth: 340, margin: 0 }}>
              <Search size={15} />
              <input
                type="search"
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                placeholder="Tìm theo tên, MSSV hoặc email…"
                aria-label="Tìm sinh viên trong lớp"
              />
            </label>
          )}
          {students.length === 0 ? (
            <p className="fine">
              Chưa có sinh viên nào ghi danh vào học phần <strong>{course.title}</strong>. Bạn có thể ghi danh hàng loạt theo danh sách MSSV ở khung bên phải.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {students
                .filter(({ enrollment: e }) => {
                  const q = studentQuery.trim().toLocaleLowerCase('vi');
                  if (!q) return true;
                  return `${e.studentId} ${e.studentName || ''} ${e.email || ''}`
                    .toLocaleLowerCase('vi')
                    .includes(q);
                })
                .map(({ enrollment: e, progress: p }) => {
                const displayLabel = formatStudentLabel(e.studentId, e.studentName);
                const confirmingRemove = confirmRemoveId === e.studentId;
                return (
                  <div
                    key={e.studentId}
                    className="split"
                    style={{
                      padding: '10px 12px',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: '1 1 210px' }}>
                      <strong style={{ display: 'block', overflowWrap: 'anywhere' }}>{displayLabel}</strong>
                      <div className="fine" style={{ overflowWrap: 'anywhere' }}>
                        {e.email || 'Chưa có tài khoản'} · Điểm: <b>{p.overallPercent}%</b> ·{' '}
                        {e.certificateIssuedAt ? 'Đã cấp chứng chỉ' : 'Chưa cấp chứng chỉ'}
                      </div>
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn small"
                        disabled={busy}
                        onClick={() => void switchTrack(e)}
                      >
                        Hệ: {e.track === 'audit' ? 'Dự thính' : 'Chứng nhận'} (Đổi)
                      </button>
                      {confirmingRemove ? (
                        <>
                          <button
                            type="button"
                            className="btn small danger"
                            onClick={() => {
                              setConfirmRemoveId(null);
                              void removeStudent(e.studentId, displayLabel);
                            }}
                          >
                            Xác nhận xoá
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => setConfirmRemoveId(null)}
                          >
                            Huỷ
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn small danger"
                          title="Xoá khỏi lớp"
                          aria-label={`Xoá ${displayLabel} khỏi lớp`}
                          onClick={() => setConfirmRemoveId(e.studentId)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="panel fields" style={{ minWidth: 0 }}>
          <h3>
            <UserPlus size={16} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Ghi danh hàng loạt (MSSV)
          </h3>
          <p className="fine">Dán danh sách Mã số sinh viên HUST (mỗi MSSV trên một dòng):</p>
          <textarea
            rows={4}
            aria-label="Danh sách MSSV ghi danh"
            value={mssvBatch}
            onChange={(e) => setMssvBatch(e.target.value)}
            placeholder={'Ví dụ:\n202615001\n202615002'}
            style={{ width: '100%', minWidth: 0 }}
          />
          <button
            type="button"
            className="btn primary"
            style={{ width: '100%', whiteSpace: 'normal', textAlign: 'center' }}
            disabled={busy}
            onClick={() => void batchEnroll()}
          >
            Ghi danh theo danh sách MSSV
          </button>
        </aside>
      </div>
      )}

      {/* Tab 2: Histogram & Rescore */}
      {activeTab === 'grades' && (
      <div className="two-col">
        <section className="panel fields" style={{ minWidth: 0 }}>
          <h2>Phổ điểm lớp học</h2>
          {(() => {
            const maxBucket = Math.max(1, ...buckets);
            return (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                  gap: 10,
                  alignItems: 'end',
                  height: 132,
                }}
              >
                {['0–25%', '26–50%', '51–75%', '76–100%'].map((lbl, idx) => {
                  const count = buckets[idx];
                  const barHeight = count === 0 ? 6 : Math.max(18, Math.round((count / maxBucket) * 92));
                  return (
                    <div key={lbl} style={{ textAlign: 'center', minWidth: 0, display: 'grid', gap: 4, alignItems: 'end' }}>
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: count === 0 ? '#94a3b8' : '#0b3b66' }}>
                        {count} SV
                      </span>
                      <div
                        style={{
                          height: barHeight,
                          background: count === 0 ? '#e2e8f0' : '#1267d6',
                          borderRadius: '8px 8px 0 0',
                        }}
                      />
                      <small className="fine">{lbl}</small>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12, display: 'grid', gap: 10 }}>
            <h3>Chấm lại điểm câu hỏi tự động</h3>
            {courseProblems.length > 0 ? (
              <>
                <label className="field">
                  Chọn câu hỏi trong học phần ({courseProblems.length} câu):
                  <select
                    value={rescoreLoc}
                    onChange={(e) => setRescoreLoc(e.target.value)}
                  >
                    {courseProblems.map((p) => (
                      <option key={p.locationId} value={p.locationId}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <small style={{ overflowWrap: 'anywhere' }}>Mã định danh: {rescoreLoc}</small>
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={() => void rescore('all')}
                  >
                    <RefreshCw size={13} /> Chấm lại toàn lớp
                  </button>
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={busy}
                    onClick={() => void rescore('improve_only')}
                  >
                    Chỉ cập nhật nếu tăng điểm
                  </button>
                </div>
              </>
            ) : (
              <p className="fine">
                Học phần này chưa có câu hỏi chấm tự động. Điểm được tính theo các bài giảng học viên đã hoàn thành cùng Fein.
              </p>
            )}
          </div>
        </section>
      </div>
      )}

      {/* Tab 4: Certificates & eHUST Export */}
      {activeTab === 'export' && (
      <section className="panel fields" style={{ minWidth: 0 }}>
        <h2>Đồng bộ QLĐT / eHUST &amp; Cấp chứng chỉ</h2>
        <div className="two-col">
          <div className="fields">
            <h3>Xuất bộ câu hỏi JSON (eHUST)</h3>
            <label className="field">
              Phạm vi xuất đề JSON:
              <select value={exportSubId} onChange={(e) => setExportSubId(e.target.value)}>
                <option value="all">Toàn bộ học phần</option>
                {allSubsections.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.shortTitle}
                  </option>
                ))}
              </select>
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={async () => {
                  setEhustJson('');
                  const d = await send(
                    '/instructor',
                    { action: 'ehust_json', subsectionId: exportSubId },
                    (r) => `Đã xuất ${r.ehustPayload.questions.length} câu hỏi (${dLabel(exportSubId, allSubsections)}).`,
                  );
                  if (d) setEhustJson(JSON.stringify(d.ehustPayload, null, 2));
                }}
              >
                Xuất bộ câu hỏi JSON (eHUST)
              </button>
              {ehustJson && (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      void navigator.clipboard.writeText(ehustJson).then(
                        () => {
                          setCopiedJson(true);
                          window.setTimeout(() => setCopiedJson(false), 1800);
                        },
                        () => setErrorMsg('Trình duyệt không cho sao chép. Hãy chọn nội dung trong khung rồi sao chép.'),
                      )
                    }
                  >
                    <Copy size={14} /> {copiedJson ? 'Đã sao chép' : 'Sao chép JSON'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const blob = new Blob([ehustJson], { type: 'application/json;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `ehust-${course.number}-${exportSubId}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    <FileDown size={14} /> Tải tệp .json
                  </button>
                </>
              )}
            </div>
            {ehustJson && (
              <textarea
                rows={7}
                readOnly
                aria-label="Kết quả JSON đồng bộ eHUST"
                value={ehustJson}
                style={{
                  width: '100%',
                  minWidth: 0,
                  fontFamily: 'JetBrains Mono, monospace',
                  fontSize: '0.75rem',
                }}
              />
            )}
          </div>

          <div className="fields">
            <h3>Cấp chứng chỉ hoàn thành</h3>
            <p className="fine">
              Chỉ học viên hệ Chứng nhận đã đạt từ {Math.round(course.gradingPolicy.passCutoff * 100)}% trở lên được cấp. Hiện có{' '}
              <strong>{eligibleCount}</strong> học viên đủ điều kiện và chưa có chứng chỉ.
            </p>
            {confirmBulkCert ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={async () => {
                    setConfirmBulkCert(false);
                    const d = await send(
                      '/instructor',
                      { action: 'issue_certificates' },
                      (r) =>
                        `Đã cấp ${r.issuedCount} chứng chỉ mới. ${r.alreadyIssued} học viên đã có từ trước, ${r.notPassed} chưa đạt điểm, ${r.auditCount} học dự thính.`,
                    );
                    if (d) await refreshClassData();
                  }}
                >
                  <Award size={15} /> Cấp cho {eligibleCount} học viên
                </button>
                <button type="button" className="btn" onClick={() => setConfirmBulkCert(false)}>
                  Huỷ
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn primary"
                style={{ width: 'fit-content' }}
                disabled={eligibleCount === 0}
                onClick={() => setConfirmBulkCert(true)}
              >
                <Award size={15} /> Cấp chứng chỉ hàng loạt
              </button>
            )}
          </div>
        </div>
      </section>
      )}

      {/* Tab 3: Timed Exam Proctoring & ORA Grading */}
      {activeTab === 'exams' && (
      <section className="panel fields" style={{ minWidth: 0 }}>
        <h2>
          <ShieldAlert size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
          Thi tính giờ &amp; Chấm bài
        </h2>

        {students.length === 0 ? (
          <p className="fine">
            Vui lòng ghi danh sinh viên vào lớp trước khi bù giờ thi, đặt lại lượt làm bài hoặc gia hạn hạn nộp.
          </p>
        ) : (
          <>
            <label className="field">
              Sinh viên cần hỗ trợ
              <select value={examStudentId} onChange={(e) => setExamStudentId(e.target.value)}>
                {students.map(({ enrollment: e }) => (
                  <option key={e.studentId} value={e.studentId}>
                    {formatStudentLabel(e.studentId, e.studentName)} ({e.email || e.studentId})
                  </option>
                ))}
              </select>
            </label>

            {timedSubsections.length > 0 ? (
              <div className="field-pair" style={{ alignItems: 'end' }}>
                <label className="field">
                  Bài thi tính giờ
                  <select value={examSubsectionId} onChange={(e) => setExamSubsectionId(e.target.value)}>
                    {timedSubsections.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="actions" style={{ alignItems: 'end' }}>
                  <label className="field" style={{ width: 110 }}>
                    Số phút bù
                    <input
                      type="number"
                      min={1}
                      max={240}
                      value={extraMinutes}
                      onChange={(e) => setExtraMinutes(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !examStudentId}
                    onClick={() =>
                      void changeExam('exam_allowance', `Đã bù thêm ${extraMinutes} phút làm bài cho ${selectedStudentLabel}.`)
                    }
                  >
                    <Clock3 size={14} /> Bù giờ
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy || !examStudentId}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Đặt lại lượt thi của ${selectedStudentLabel}? Câu trả lời và điểm của lượt thi cũ sẽ bị xoá, không khôi phục được.`,
                        )
                      )
                        void changeExam('exam_reset', `Đã đặt lại lượt thi cho ${selectedStudentLabel}.`);
                    }}
                  >
                    Đặt lại lượt thi
                  </button>
                </div>
              </div>
            ) : (
              <p className="fine">Học phần chưa có bài thi tính giờ. Đặt thời gian thi cho một mục trong trang Soạn khoá học để dùng phần này.</p>
            )}

            {course.pacing === 'instructor' && allSubsections.length > 0 && (
              <div className="field-pair" style={{ alignItems: 'end' }}>
                <label className="field">
                  Gia hạn nộp cho mục
                  <select value={dueSubsectionId} onChange={(e) => setDueSubsectionId(e.target.value)}>
                    {allSubsections.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="actions" style={{ alignItems: 'end' }}>
                  <label className="field">
                    Hạn nộp mới
                    <input type="date" value={newDueDate} onChange={(e) => setNewDueDate(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy || !examStudentId || !newDueDate}
                    onClick={() =>
                      void send(
                        '/instructor',
                        { action: 'extend_due_date', studentId: examStudentId, subsectionId: dueSubsectionId, newDueDate },
                        () => `Đã gia hạn cho ${selectedStudentLabel} đến hết ngày ${newDueDate.split('-').reverse().join('/')}.`,
                      )
                    }
                  >
                    Gia hạn
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {attempts.length > 0 && (
          <div style={{ display: 'grid', gap: 6 }}>
            {attempts.map((a) => {
              const stu = students.find((s) => s.enrollment.studentId === a.studentId);
              const subTitle =
                allSubsections.find((s) => s.id === a.subsectionId)?.shortTitle || a.subsectionId;
              return (
                <div key={a.studentId + a.subsectionId} className="fine" style={{ overflowWrap: 'anywhere' }}>
                  • <b>{formatStudentLabel(a.studentId, stu?.enrollment.studentName)}</b> · Mục{' '}
                  <b>{subTitle}</b> · Trạng thái:{' '}
                  <b>{EXAM_STATUS_LABELS[a.status] || a.status}</b> · Bù giờ: {a.allowanceMinutes}{' '}
                  phút
                </div>
              );
            })}
          </div>
        )}

        {manualSubs.length > 0 && (
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }}>
            <h3>
              Bài giảng viên chấm ({manualSubs.length} bài, {waitingCount} chờ chấm)
            </h3>
            {manualSubs.map(({ submission: s, component }) => {
              const key = `${s.studentId}::${s.componentId}`;
              const stu = students.find((x) => x.enrollment.studentId === s.studentId);
              const waiting = awaitsGrading(s);
              const criteria = component.ora
                ? component.ora.rubric.map((c) => ({
                    id: c.id,
                    label: c.name,
                    max: Math.max(0, ...c.options.map((o) => o.points)),
                    saved: s.oraState?.staffScores?.[c.id],
                  }))
                : [{ id: 'score', label: 'Điểm', max: s.maxScore, saved: s.score }];
              // Empty until the lecturer types a score, so nobody gets a default grade by accident.
              const draft = gradeDrafts[key] || {
                scores: Object.fromEntries(criteria.map((c) => [c.id, waiting ? '' : String(c.saved ?? '')])),
                comment: waiting ? '' : s.staffComment || s.oraState?.staffComment || '',
              };
              const setDraft = (next: Partial<typeof draft>) =>
                setGradeDrafts((prev) => ({ ...prev, [key]: { ...draft, ...next } }));
              const studentLabel = formatStudentLabel(s.studentId, stu?.enrollment.studentName);
              return (
                <div
                  key={key}
                  style={{
                    padding: 14,
                    border: '1px solid #e2e8f0',
                    borderRadius: 12,
                    display: 'grid',
                    gap: 10,
                  }}
                >
                  <div className="split" style={{ flexWrap: 'wrap' }}>
                    <strong>
                      {studentLabel} · {component.title}
                    </strong>
                    <span className="badge">{waiting ? 'Chờ chấm' : `Điểm: ${s.score}/${s.maxScore}`}</span>
                  </div>
                  <div style={{ display: 'grid', gap: 6 }}>
                    <p className="fine" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', margin: 0 }}>
                      {expandedOraKeys[key] || String(s.answer).length <= 240
                        ? String(s.answer)
                        : `${String(s.answer).slice(0, 240)}…`}
                    </p>
                    {String(s.answer).length > 240 && (
                      <button
                        type="button"
                        className="sd-text-action"
                        style={{ width: 'fit-content' }}
                        onClick={() =>
                          setExpandedOraKeys((prev) => ({ ...prev, [key]: !prev[key] }))
                        }
                      >
                        {expandedOraKeys[key] ? 'Thu gọn bài làm' : 'Mở toàn bộ bài làm'}
                      </button>
                    )}
                  </div>
                  <div className="field-pair">
                    {criteria.map((c) => (
                      <label className="field" key={c.id}>
                        {c.label} (0 đến {c.max})
                        <input
                          type="number"
                          inputMode="decimal"
                          min={0}
                          max={c.max}
                          step="any"
                          value={draft.scores[c.id] ?? ''}
                          onChange={(e) => setDraft({ scores: { ...draft.scores, [c.id]: e.target.value } })}
                        />
                      </label>
                    ))}
                  </div>
                  <label className="field">
                    Nhận xét gửi học viên
                    <textarea
                      rows={2}
                      maxLength={5000}
                      value={draft.comment}
                      onChange={(e) => setDraft({ comment: e.target.value })}
                    />
                  </label>
                  <div>
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={busy || criteria.some((c) => !draft.scores[c.id]?.trim())}
                      onClick={() => void saveGrade(s, draft.scores, draft.comment, studentLabel)}
                    >
                      <CheckCircle2 size={13} /> Lưu điểm chấm
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      )}
    </div>
  );
}

function dLabel(
  exportSubId: string,
  allSubsections: Array<{ id: string; shortTitle: string }>,
) {
  if (exportSubId === 'all') return 'Toàn bộ học phần';
  return allSubsections.find((s) => s.id === exportSubId)?.shortTitle || exportSubId;
}
