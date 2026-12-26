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
  reset: 'Đã đặt lại lượt thi',
  expired: 'Hết thời gian',
};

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
              .filter((c) => c.type === 'problem' && c.problem)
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
          hasAssessment: sub.units.some((u) =>
            u.components.some((c) => c.type === 'problem' || c.type === 'roleflip'),
          ),
        })),
      ),
    [course],
  );

  const defaultExportSubId =
    allSubsections.find((s) => s.hasAssessment)?.id || allSubsections[0]?.id || 'all';
  const defaultExamSubId = allSubsections[0]?.id || 'sub-1-1';

  const [rescoreLoc, setRescoreLoc] = useState(courseProblems[0]?.locationId || '');
  const [exportSubId, setExportSubId] = useState(defaultExportSubId);
  const [ehustJson, setEhustJson] = useState('');
  const [examStudentId, setExamStudentId] = useState(initialStudents[0]?.enrollment.studentId || '');
  const [examSubsectionId, setExamSubsectionId] = useState(defaultExamSubId);
  const [oraDrafts, setOraDrafts] = useState<
    Record<string, { structure: number; content: number; comment: string }>
  >({});
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'roster' | 'grades' | 'exams' | 'export'>('roster');
  const [studentQuery, setStudentQuery] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmBulkCert, setConfirmBulkCert] = useState(false);
  const [expandedOraKeys, setExpandedOraKeys] = useState<Record<string, boolean>>({});
  const [copiedJson, setCopiedJson] = useState(false);

  async function refreshClassData() {
    const refreshed = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/instructor');
    if (!refreshed.ok) return;
    const full = await refreshed.json();
    if (full.studentSummaries) {
      setStudents(full.studentSummaries);
      if (!examStudentId && full.studentSummaries[0]) {
        setExamStudentId(full.studentSummaries[0].enrollment.studentId);
      }
    }
    if (full.examAttempts) setAttempts(full.examAttempts);
    if (full.submissions) setSubmissions(full.submissions);
  }

  async function batchEnroll() {
    setErrorMsg('');
    setMsg('');
    if (!mssvBatch.trim()) {
      setErrorMsg('Vui lòng nhập ít nhất một Mã số sinh viên (MSSV) trước khi ghi danh.');
      return;
    }
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'batch_enroll', mssvList: mssvBatch, track: 'honor' }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể ghi danh danh sách MSSV.');
      return;
    }
    if (data.enrollments) {
      await refreshClassData();
      setMssvBatch('');
      setMsg(`Đã ghi danh thành công ${data.addedCount} sinh viên vào học phần ${course.number}.`);
    }
  }

  async function removeStudent(studentId: string, label: string) {
    setErrorMsg('');
    setMsg('');
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unenroll_student', studentId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setErrorMsg(data.error || 'Không thể xoá học viên khỏi danh sách lớp.');
      return;
    }
    setStudents((prev) => prev.filter((s) => s.enrollment.studentId !== studentId));
    if (examStudentId === studentId) {
      const remaining = students.filter((s) => s.enrollment.studentId !== studentId);
      setExamStudentId(remaining[0]?.enrollment.studentId || '');
    }
    setMsg(`Đã xoá ${label} khỏi danh sách lớp.`);
  }

  async function switchTrack(studentId: string, track: 'audit' | 'honor') {
    setErrorMsg('');
    setMsg('');
    await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'switch_track', studentId, track }),
    });
    setStudents((prev) =>
      prev.map((s) =>
        s.enrollment.studentId === studentId ? { ...s, enrollment: { ...s.enrollment, track } } : s,
      ),
    );
    const label = track === 'honor' ? 'Hệ Chứng nhận' : 'Hệ Dự thính';
    setMsg(`Đã chuyển học viên ${formatStudentLabel(studentId)} sang ${label}.`);
  }

  async function instructorAction(payload: Record<string, unknown>, successText: string) {
    setErrorMsg('');
    setMsg('');
    const res = await fetch('/api/lms/courses/' + encodeURIComponent(course.id) + '/instructor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể thực hiện thao tác giảng viên.');
      return null;
    }
    setMsg(successText);
    return data;
  }

  function exportGradeCSV() {
    const header = 'MSSV,HoTen,Email,HeDaoTao,DiemTongKet,TrangThai\n';
    const rows = students
      .map(
        (s) =>
          `${s.enrollment.studentId},"${formatStudentLabel(s.enrollment.studentId, s.enrollment.studentName)}",${s.enrollment.email},${s.enrollment.track === 'audit' ? 'DuThinh' : 'ChungNhan'},${s.progress.overallPercent}%,${s.progress.passed ? 'DAT' : 'DANG_HOC'}`,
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

  // Score histogram buckets (0-25, 26-50, 51-75, 76-100)
  const buckets = [0, 0, 0, 0];
  for (const s of students) {
    const p = s.progress.overallPercent;
    if (p <= 25) buckets[0]++;
    else if (p <= 50) buckets[1]++;
    else if (p <= 75) buckets[2]++;
    else buckets[3]++;
  }

  const oraSubs = submissions.filter((s) => s.oraState);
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
      {msg && <p className="notice">{msg}</p>}

      {/* 4 Clean Instructor Workspace Tabs */}
      <div className="tabs" role="tablist" aria-label="Phân khu quản lý lớp học">
        {(
          [
            ['roster', `Danh sách lớp (${students.length})`],
            ['grades', 'Phổ điểm & Chấm lại'],
            ['exams', `Thi & Tự luận (${attempts.length + oraSubs.length})`],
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
            aria-pressed={activeTab === key}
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
                        {e.email} · Điểm: <b>{p.overallPercent}%</b> ·{' '}
                        {e.certificateIssuedAt ? 'Đã cấp chứng chỉ' : 'Chưa cấp chứng chỉ'}
                      </div>
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() =>
                          void switchTrack(e.studentId, e.track === 'audit' ? 'honor' : 'audit')
                        }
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
                    onClick={async () => {
                      const d = await instructorAction(
                        { action: 'rescore_problem', locationId: rescoreLoc, mode: 'all' },
                        `Đã chấm lại toàn bộ bài nộp của câu hỏi đã chọn.`,
                      );
                      if (d) await refreshClassData();
                    }}
                  >
                    <RefreshCw size={13} /> Chấm lại toàn lớp
                  </button>
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={async () => {
                      const d = await instructorAction(
                        { action: 'rescore_problem', locationId: rescoreLoc, mode: 'improve_only' },
                        'Đã chấm lại điểm (chỉ cập nhật khi điểm học viên tăng lên).',
                      );
                      if (d) await refreshClassData();
                    }}
                  >
                    Chỉ cập nhật nếu tăng điểm
                  </button>
                </div>
              </>
            ) : (
              <p className="fine">
                Học phần này đánh giá trực tiếp qua đối thoại phản biện cùng Fein AI trên bảng trắng tương tác (chưa có câu hỏi trắc nghiệm chấm lại theo mã định danh).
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
                onClick={async () => {
                  const d = await instructorAction(
                    { action: 'ehust_json', subsectionId: exportSubId },
                    `Đã xuất dữ liệu JSON (${dLabel(exportSubId, allSubsections)}) để đồng bộ QLĐT / eHUST.`,
                  );
                  if (d?.ehustPayload) setEhustJson(JSON.stringify(d.ehustPayload, null, 2));
                }}
              >
                Xuất bộ câu hỏi JSON (eHUST)
              </button>
              {ehustJson && (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      void navigator.clipboard.writeText(ehustJson);
                      setCopiedJson(true);
                      window.setTimeout(() => setCopiedJson(false), 1800);
                    }}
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
              Hệ thống sẽ xét duyệt và cấp chứng chỉ cho các học viên thuộc hệ Chứng nhận trong lớp ({students.length} học viên).
            </p>
            {confirmBulkCert ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={students.length === 0}
                  onClick={async () => {
                    setConfirmBulkCert(false);
                    const d = await instructorAction(
                      { action: 'issue_certificates', force: true },
                      'Đã xét duyệt và cấp chứng chỉ hàng loạt cho học viên Hệ Chứng nhận.',
                    );
                    if (d) await refreshClassData();
                  }}
                >
                  <Award size={15} /> Xác nhận cấp hàng loạt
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
                disabled={students.length === 0}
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
          Giám sát thi tính giờ &amp; Chấm tự luận (ORA)
        </h2>

        {students.length === 0 ? (
          <p className="fine">
            Vui lòng ghi danh sinh viên vào lớp trước khi cấp bù giờ thi, đặt lại lượt làm bài hoặc gia hạn hạn nộp.
          </p>
        ) : (
          <>
            <div className="field-pair">
              <label className="field">
                Sinh viên cần hỗ trợ coi thi / gia hạn:
                <select
                  aria-label="Chọn sinh viên coi thi"
                  value={examStudentId}
                  onChange={(e) => setExamStudentId(e.target.value)}
                >
                  {students.map(({ enrollment: e }) => (
                    <option key={e.studentId} value={e.studentId}>
                      {formatStudentLabel(e.studentId, e.studentName)} ({e.email})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Mục bài kiểm tra / bài tập:
                <select
                  aria-label="Chọn mục kiểm tra"
                  value={examSubsectionId}
                  onChange={(e) => setExamSubsectionId(e.target.value)}
                >
                  {allSubsections.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="actions">
              <button
                type="button"
                className="btn small"
                disabled={!examStudentId}
                onClick={async () => {
                  const d = await instructorAction(
                    {
                      action: 'exam_allowance',
                      studentId: examStudentId,
                      subsectionId: examSubsectionId,
                      minutes: 15,
                    },
                    `Đã bù thêm +15 phút làm bài cho ${selectedStudentLabel}.`,
                  );
                  if (d?.attempt) {
                    setAttempts((p) => [
                      ...p.filter(
                        (a) =>
                          !(a.studentId === examStudentId && a.subsectionId === examSubsectionId),
                      ),
                      d.attempt,
                    ]);
                  }
                }}
              >
                <Clock3 size={13} /> Bù +15 phút làm bài
              </button>
              <button
                type="button"
                className="btn small"
                disabled={!examStudentId}
                onClick={async () => {
                  const d = await instructorAction(
                    {
                      action: 'exam_reset',
                      studentId: examStudentId,
                      subsectionId: examSubsectionId,
                    },
                    `Đã đặt lại lượt thi cho ${selectedStudentLabel}.`,
                  );
                  if (d?.attempt) {
                    setAttempts((p) => [
                      ...p.filter(
                        (a) =>
                          !(a.studentId === examStudentId && a.subsectionId === examSubsectionId),
                      ),
                      d.attempt,
                    ]);
                  }
                }}
              >
                Đặt lại lượt thi
              </button>
              <button
                type="button"
                className="btn small"
                disabled={!examStudentId}
                onClick={() => {
                  const nextDue = new Date(Date.now() + 7 * 86_400_000);
                  void instructorAction(
                    {
                      action: 'extend_due_date',
                      studentId: examStudentId,
                      subsectionId: examSubsectionId,
                      newDueDate: nextDue.toISOString(),
                    },
                    `Đã gia hạn hạn nộp thêm 7 ngày (đến ${nextDue.toLocaleDateString('vi-VN')}) cho ${selectedStudentLabel}.`,
                  );
                }}
              >
                Gia hạn hạn nộp (+7 ngày)
              </button>
            </div>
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

        {oraSubs.length > 0 && (
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12, display: 'grid', gap: 10 }}>
            <h3>Bài nộp tự luận (ORA) chờ chấm ({oraSubs.length})</h3>
            {oraSubs.map((s) => {
              const key = `${s.studentId}::${s.componentId}`;
              const stu = students.find((x) => x.enrollment.studentId === s.studentId);
              const draft = oraDrafts[key] || {
                structure: s.oraState?.staffScores?.['crit-structure'] ?? 5,
                content: s.oraState?.staffScores?.['crit-content'] ?? 5,
                comment: s.oraState?.staffComment || 'Cấu trúc trình bày rõ ràng, đáp ứng tiêu chí.',
              };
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
                    <strong>{studentLabel}</strong>
                    <span className="badge">
                      Điểm hiện tại: {s.score}/{s.maxScore}
                    </span>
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
                    <label className="field">
                      Điểm bố cục (0–5):
                      <input
                        type="number"
                        min={0}
                        max={5}
                        value={draft.structure}
                        onChange={(e) =>
                          setOraDrafts((prev) => ({
                            ...prev,
                            [key]: { ...draft, structure: Math.max(0, Math.min(5, Number(e.target.value) || 0)) },
                          }))
                        }
                      />
                    </label>
                    <label className="field">
                      Điểm nội dung (0–5):
                      <input
                        type="number"
                        min={0}
                        max={5}
                        value={draft.content}
                        onChange={(e) =>
                          setOraDrafts((prev) => ({
                            ...prev,
                            [key]: { ...draft, content: Math.max(0, Math.min(5, Number(e.target.value) || 0)) },
                          }))
                        }
                      />
                    </label>
                  </div>
                  <label className="field">
                    Nhận xét của giảng viên:
                    <input
                      value={draft.comment}
                      onChange={(e) =>
                        setOraDrafts((prev) => ({
                          ...prev,
                          [key]: { ...draft, comment: e.target.value },
                        }))
                      }
                    />
                  </label>
                  <div>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={async () => {
                        const total = draft.structure + draft.content;
                        const d = await instructorAction(
                          {
                            action: 'ora_staff_grade',
                            studentId: s.studentId,
                            componentId: s.componentId,
                            staffScores: {
                              'crit-structure': draft.structure,
                              'crit-content': draft.content,
                            },
                            staffComment: draft.comment,
                          },
                          `Đã lưu điểm chấm ORA (${total}/${s.maxScore}) cho ${studentLabel}.`,
                        );
                        if (d?.submission) {
                          setSubmissions((prev) =>
                            prev.map((x) =>
                              x.studentId === s.studentId && x.componentId === s.componentId
                                ? d.submission
                                : x,
                            ),
                          );
                        }
                      }}
                    >
                      <CheckCircle2 size={13} /> Lưu điểm chấm ({draft.structure + draft.content}/{s.maxScore})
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
