'use client';

import { useState } from 'react';
import {
  Check,
  CopyPlus,
  Download,
  EyeOff,
  FilePlus2,
  FolderPlus,
  Layers,
  Plus,
  Save,
  Settings,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type { CourseRole, LMSCourse, UnitComponentType } from '@/lib/lms-types';

const ROLE_LABELS: Record<CourseRole, string> = {
  admin: 'Quản trị học phần',
  staff: 'Giảng viên phụ trách',
  ora_ta: 'Trợ giảng chấm tự luận',
};

const COMP_TYPE_LABELS: Record<string, string> = {
  html: 'BÀI ĐỌC HTML',
  video: 'VIDEO BÀI GIẢNG',
  roleflip: 'PHÒNG HỌC FEIN',
  problem: 'CÂU HỎI TRẮC NGHIỆM',
  coderunner: 'BÀI LẬP TRÌNH',
  ora: 'TỰ LUẬN ORA',
  pdf: 'SLIDE PDF',
  discussion: 'THẢO LUẬN',
};

function localizeGradingName(name: string) {
  const map: Record<string, string> = {
    Homework: 'Bài tập về nhà',
    'Final Exam': 'Thi cuối kỳ',
    'Weekly Check In Exam': 'Kiểm tra định kỳ',
  };
  return map[name] || name;
}

export default function StudioClient({
  initialCourses,
  initialCourseId,
  canDeleteCourses,
}: {
  initialCourses: LMSCourse[];
  initialCourseId?: string;
  canDeleteCourses: boolean;
}) {
  const startCourse =
    initialCourses.find((c) => c.id === initialCourseId) || initialCourses[0];
  const [courses, setCourses] = useState(initialCourses);
  const [selectedId, setSelectedId] = useState(startCourse?.id || '');
  const [course, setCourse] = useState<LMSCourse | undefined>(startCourse);
  const [tab, setTab] = useState<'outline' | 'schedule' | 'advanced' | 'files' | 'team'>('outline');
  const [newTitle, setNewTitle] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [newRun, setNewRun] = useState('2026-2');
  const [rerunId, setRerunId] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Team & XML states
  const [teamEmail, setTeamEmail] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamRole, setTeamRole] = useState<CourseRole>('staff');
  const [xmlEditId, setXmlEditId] = useState<string | null>(null);

  function syncActiveCourseBroadcast(id: string) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('rf-studio-course-change', { detail: { courseId: id } }));
    window.history.replaceState(null, '', '/teacher/studio?courseId=' + encodeURIComponent(id));
  }

  function selectCourse(id: string) {
    const found = courses.find((c) => c.id === id);
    if (found) {
      setSelectedId(id);
      setCourse(structuredClone(found));
      setStatusMsg('');
      setErrorMsg('');
      syncActiveCourseBroadcast(id);
    }
  }

  async function saveCourse(updated = course) {
    if (!updated) return;
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/lms/courses/' + encodeURIComponent(updated.id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Lỗi lưu cấu hình học phần.');
        return;
      }
      setCourse(data.course);
      setCourses((prev) => prev.map((c) => (c.id === data.course.id ? data.course : c)));
      setStatusMsg('Đã lưu cấu hình và nội dung học phần thành công.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteCourse() {
    if (!course || !window.confirm(`Xoá học phần «${course.title}» cùng dữ liệu ghi danh, bài nộp và thảo luận của học phần này?`)) return;
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const response = await fetch('/api/lms/courses/' + encodeURIComponent(course.id), { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Không thể xoá học phần.');
      const remaining = courses.filter((item) => item.id !== course.id);
      setCourses(remaining);
      setSelectedId(remaining[0]?.id || '');
      setCourse(remaining[0]);
      syncActiveCourseBroadcast(remaining[0]?.id || '');
      setStatusMsg(`Đã xoá học phần «${course.title}».`);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Không thể xoá học phần.');
    } finally {
      setBusy(false);
    }
  }

  async function createCourse(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg('');
    setErrorMsg('');
    if (!newTitle.trim() || !newNumber.trim() || !newRun.trim()) {
      setErrorMsg(
        'Vui lòng nhập đầy đủ Tên học phần, Mã học phần và Mã lớp học kỳ trước khi khởi tạo.',
      );
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/lms/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          org: 'SoDiTEC',
          number: newNumber.trim(),
          run: newRun.trim(),
          rerunFromId: rerunId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Không thể khởi tạo học phần mới.');
        return;
      }
      setCourses((prev) => [...prev, data.course]);
      setSelectedId(data.course.id);
      setCourse(data.course);
      setNewTitle('');
      setNewNumber('');
      syncActiveCourseBroadcast(data.course.id);
      setStatusMsg(`Đã khởi tạo học phần ${data.course.title} (${data.course.number}).`);
    } finally {
      setBusy(false);
    }
  }

  function addSection() {
    setCourse((c) => {
      if (!c) return c;
      return {
        ...c,
        sections: [
          ...c.sections,
          {
            id: 'sec-' + crypto.randomUUID().slice(0, 8),
            title: `Chương ${c.sections.length + 1}: Chủ đề mới`,
            hideFromLearners: false,
            subsections: [],
          },
        ],
      };
    });
  }

  function addSubsection(secIdx: number) {
    setCourse((c) => {
      if (!c) return c;
      const next = structuredClone(c);
      next.sections[secIdx].subsections.push({
        id: 'sub-' + crypto.randomUUID().slice(0, 8),
        title: `Mục nhỏ ${next.sections[secIdx].subsections.length + 1}`,
        gradingCategory: 'hw',
        hideFromLearners: false,
        assessmentVisibility: 'always',
        units: [],
      });
      return next;
    });
  }

  function addUnit(secIdx: number, subIdx: number, compType: UnitComponentType) {
    const unitLabelMap: Record<string, string> = {
      html: 'Bài đọc lý thuyết',
      video: 'Bài giảng tương tác Fein',
      problem: 'Bài tập trắc nghiệm',
      coderunner: 'Bài tập lập trình',
    };
    setCourse((c) => {
      if (!c) return c;
      const next = structuredClone(c);
      const id = 'comp-' + crypto.randomUUID().slice(0, 8);
      next.sections[secIdx].subsections[subIdx].units.push({
        id: 'unit-' + crypto.randomUUID().slice(0, 8),
        title: `Bài mới: ${unitLabelMap[compType] || compType}`,
        published: false,
        hideFromLearners: false,
        restrictedGroupIds: [],
        components: [
          compType === 'problem'
            ? {
                id,
                type: 'problem',
                title: 'Câu hỏi trắc nghiệm mới',
                problem: {
                  kind: 'multiple_choice',
                  locationId: 'block-v1:' + next.org + '+' + next.number + '+' + id,
                  weight: 1,
                  maxAttempts: 3,
                  showAnswer: 'always',
                  promptHtml: 'Nội dung câu hỏi mới?',
                  choices: ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'],
                  correctIndex: 0,
                  explanation: 'Giải thích đáp án.',
                  xmlSource: `<problem>\n  <multiplechoiceresponse>\n    <p>Nội dung câu hỏi mới?</p>\n    <choicegroup type="MultipleChoice">\n      <choice correct="true">Phương án A</choice>\n      <choice correct="false">Phương án B</choice>\n    </choicegroup>\n  </multiplechoiceresponse>\n</problem>`,
                },
              }
            : compType === 'video'
              ? {
                  id,
                  type: 'roleflip',
                  title: 'Bài giảng tương tác cùng Fein',
                  roleflipLessonId: 'latex-1-gioi-thieu',
                }
              : {
                  id,
                  type: compType,
                  title: unitLabelMap[compType] || 'Thành phần nội dung',
                  html: '<p>Nội dung bài giảng HTML.</p>',
                },
        ],
      });
      return next;
    });
  }

  function exportBackup() {
    if (!course) return;
    const blob = new Blob([JSON.stringify(course, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${course.number}-${course.run}-sao-luu.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {/* Course Switcher & New/Re-run Creator */}
      <div className="panel" style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        {course && (
        <div className="split" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0, flex: '1 1 280px' }}>
            <Layers size={20} color="#1267d6" />
            <select
              value={selectedId}
              onChange={(e) => selectCourse(e.target.value)}
              aria-label="Chọn học phần trong Studio"
              style={{
                minWidth: 0,
                maxWidth: '100%',
                flex: '1 1 240px',
                fontWeight: 700,
                padding: '8px 12px',
                borderRadius: 10,
                border: '1px solid rgba(11,59,102,0.16)',
              }}
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.org} · {c.number} · {c.run})
                </option>
              ))}
            </select>
          </div>
          <div className="actions">
            <button type="button" className="btn small" onClick={exportBackup}>
              <Download size={14} /> Sao lưu học phần (JSON)
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void saveCourse()}>
              <Save size={15} /> {busy ? 'Đang xử lý…' : 'Lưu toàn bộ học phần'}
            </button>
            {canDeleteCourses && (
              <button type="button" className="btn danger" disabled={busy} onClick={() => void deleteCourse()}>
                <Trash2 size={15} /> Xoá học phần
              </button>
            )}
          </div>
        </div>
        )}

        <form
          onSubmit={createCourse}
          noValidate
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            paddingTop: 12,
            borderTop: '1px solid #e2e8f0',
            alignItems: 'center',
          }}
        >
          <input
            aria-label="Tên học phần mới"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Tên học phần mới..."
            className="text-input"
            style={{ flex: '1 1 200px', width: 'auto' }}
          />
          <input
            aria-label="Mã học phần mới"
            value={newNumber}
            onChange={(e) => setNewNumber(e.target.value)}
            placeholder="Mã môn (VD: IT3800)"
            className="text-input"
            style={{ flex: '1 1 190px', width: 'auto' }}
          />
          <input
            aria-label="Mã lớp học kỳ"
            value={newRun}
            onChange={(e) => setNewRun(e.target.value)}
            placeholder="Học kỳ (2026-2)"
            className="text-input"
            style={{ flex: '1 1 150px', width: 'auto' }}
          />
          <select
            aria-label="Chọn học phần gốc để mở lớp kỳ mới"
            value={rerunId}
            onChange={(e) => setRerunId(e.target.value)}
            className="text-input"
            style={{ flex: '0 1 210px', width: 'auto' }}
          >
            <option value="">Tạo mới hoàn toàn</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                Mở kỳ mới từ: {c.number}
              </option>
            ))}
          </select>
          <button type="submit" className="btn" disabled={busy}>
            <CopyPlus size={15} /> {rerunId ? 'Mở lớp học kỳ mới' : '+ Tạo học phần mới'}
          </button>
        </form>

        {errorMsg && (
          <p className="error" role="alert">
            {errorMsg}
          </p>
        )}
        {statusMsg && <p className="notice">{statusMsg}</p>}
      </div>

      {!course ? (
        <div className="panel" style={{ padding: '32px 24px', textAlign: 'center', color: '#475569' }}>
          Chưa có học phần nào. Hãy khởi tạo học phần mới ở trên.
        </div>
      ) : (
      <>
      {/* Studio Sub-tabs — single clean horizontal row */}
      <div
        className="tabs"
        style={{
          display: 'inline-flex',
          flexWrap: 'nowrap',
          overflowX: 'auto',
          maxWidth: '100%',
          scrollbarWidth: 'none',
          width: 'fit-content',
        }}
      >
        {(
          [
            ['outline', 'Nội dung chương mục', Layers],
            ['schedule', 'Lịch trình & Mô tả', Settings],
            ['advanced', 'Cài đặt Thi & SEB', Shield],
            ['files', 'Tài liệu & Đường dẫn', FilePlus2],
            ['team', 'Đội ngũ giảng dạy', Users],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className="tab"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* TAB: OUTLINE */}
      {tab === 'outline' && (
        <div className="panel fields" style={{ minWidth: 0 }}>
          <div className="split" style={{ flexWrap: 'wrap' }}>
            <h2>Cấu trúc Chương → Mục nhỏ → Bài học</h2>
            <button type="button" className="btn primary small" onClick={addSection}>
              <FolderPlus size={14} /> Thêm chương
            </button>
          </div>

          {course.sections.map((sec, sIdx) => (
            <div
              key={sec.id}
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: 12,
                padding: 14,
                display: 'grid',
                gap: 10,
                minWidth: 0,
              }}
            >
              <div className="split" style={{ flexWrap: 'wrap' }}>
                <input
                  aria-label={`Tên chương ${sIdx + 1}`}
                  value={sec.title}
                  onChange={(e) => {
                    const next = structuredClone(course);
                    next.sections[sIdx].title = e.target.value;
                    setCourse(next);
                  }}
                  className="text-input"
                  style={{ fontWeight: 700, flex: '1 1 220px', width: 'auto' }}
                />
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: '0.8rem',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sec.hideFromLearners}
                    onChange={(e) => {
                      const next = structuredClone(course);
                      next.sections[sIdx].hideFromLearners = e.target.checked;
                      setCourse(next);
                    }}
                  />
                  <EyeOff size={13} /> Ẩn chương
                </label>
                <button type="button" className="btn small" onClick={() => addSubsection(sIdx)}>
                  <Plus size={13} /> Thêm mục nhỏ
                </button>
              </div>

              {sec.subsections.map((sub, subIdx) => (
                <div
                  key={sub.id}
                  style={{
                    marginLeft: 12,
                    borderLeft: '3px solid #1267d6',
                    paddingLeft: 12,
                    display: 'grid',
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <div className="split" style={{ flexWrap: 'wrap' }}>
                    <input
                      aria-label={`Tên mục nhỏ ${subIdx + 1}`}
                      value={sub.title}
                      onChange={(e) => {
                        const next = structuredClone(course);
                        next.sections[sIdx].subsections[subIdx].title = e.target.value;
                        setCourse(next);
                      }}
                      className="text-input"
                      style={{ flex: '1 1 200px', width: 'auto', fontWeight: 600 }}
                    />
                    <select
                      aria-label="Nhóm trọng số điểm"
                      value={sub.gradingCategory || ''}
                      onChange={(e) => {
                        const next = structuredClone(course);
                        next.sections[sIdx].subsections[subIdx].gradingCategory =
                          e.target.value || null;
                        setCourse(next);
                      }}
                      className="text-input"
                      style={{ flex: '0 1 190px', width: 'auto' }}
                    >
                      <option value="">Không tính điểm</option>
                      {course.gradingPolicy.categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          Tính điểm: {localizeGradingName(cat.name)}
                        </option>
                      ))}
                    </select>
                    <div className="actions">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => addUnit(sIdx, subIdx, 'html')}
                      >
                        + Bài đọc HTML
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => addUnit(sIdx, subIdx, 'video')}
                      >
                        + Bài giảng Fein
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => addUnit(sIdx, subIdx, 'problem')}
                      >
                        + Câu hỏi
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => addUnit(sIdx, subIdx, 'coderunner')}
                      >
                        + Bài lập trình
                      </button>
                    </div>
                  </div>

                  {sub.units.map((u, uIdx) => (
                    <div
                      key={u.id}
                      style={{
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        borderRadius: 10,
                        padding: 10,
                        display: 'grid',
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <div className="split" style={{ flexWrap: 'wrap' }}>
                        <strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{u.title}</strong>
                        <div className="actions">
                          <button
                            type="button"
                            className={'btn small ' + (u.published ? 'primary' : '')}
                            onClick={() => {
                              const next = structuredClone(course);
                              next.sections[sIdx].subsections[subIdx].units[uIdx].published =
                                !u.published;
                              setCourse(next);
                            }}
                          >
                            <Check size={13} /> {u.published ? 'Đã xuất bản' : 'Xuất bản bài'}
                          </button>
                        </div>
                      </div>
                      {u.components.map((comp, compIdx) => (
                        <div key={comp.id} style={{ fontSize: '0.82rem', color: '#475569', minWidth: 0 }}>
                          <span style={{ overflowWrap: 'anywhere' }}>
                            • [{COMP_TYPE_LABELS[comp.type] || comp.type.toUpperCase()}] {comp.title}
                          </span>
                          {comp.type === 'problem' && comp.problem && (
                            <div style={{ marginTop: 6 }}>
                              <button
                                type="button"
                                className="btn small"
                                onClick={() => setXmlEditId(xmlEditId === comp.id ? null : comp.id)}
                              >
                                {xmlEditId === comp.id ? 'Đóng trình sửa XML' : 'Sửa mã nguồn XML'}
                              </button>
                              {xmlEditId === comp.id && (
                                <textarea
                                  rows={5}
                                  aria-label="Mã nguồn XML câu hỏi"
                                  value={
                                    comp.problem.xmlSource ||
                                    `<problem>\n  <p>${comp.problem.promptHtml}</p>\n</problem>`
                                  }
                                  onChange={(e) => {
                                    const next = structuredClone(course);
                                    const targetComp =
                                      next.sections[sIdx].subsections[subIdx].units[uIdx].components[
                                        compIdx
                                      ];
                                    if (targetComp.problem) {
                                      targetComp.problem.xmlSource = e.target.value;
                                    }
                                    setCourse(next);
                                  }}
                                  className="text-input"
                                  style={{
                                    marginTop: 6,
                                    fontFamily: 'JetBrains Mono, monospace',
                                    fontSize: '0.78rem',
                                  }}
                                />
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* TAB: SCHEDULE & DETAILS */}
      {tab === 'schedule' && (
        <div className="panel fields" style={{ minWidth: 0 }}>
          <h2>Lịch trình &amp; Thông tin học phần</h2>
          <div className="field-pair">
            <label className="field">
              Tên hiển thị học phần
              <input
                value={course.title}
                onChange={(e) => setCourse({ ...course, title: e.target.value })}
              />
            </label>
            <label className="field">
              Nhịp độ tổ chức lớp
              <select
                value={course.pacing}
                onChange={(e) =>
                  setCourse({ ...course, pacing: e.target.value as 'self' | 'instructor' })
                }
              >
                <option value="self">Tự học linh hoạt</option>
                <option value="instructor">Theo lịch trình giảng viên</option>
              </select>
            </label>
          </div>
          <div className="field-pair">
            <label className="field">
              Ngày mở khoá học (ISO UTC)
              <input
                value={course.startDate}
                onChange={(e) => setCourse({ ...course, startDate: e.target.value })}
              />
            </label>
            <label className="field">
              Nhãn thời gian khai giảng hiển thị
              <input
                value={course.advertisedStart}
                onChange={(e) => setCourse({ ...course, advertisedStart: e.target.value })}
              />
            </label>
          </div>
          <label className="field">
            Mô tả tóm tắt học phần
            <textarea
              rows={2}
              value={course.shortDescription}
              onChange={(e) => setCourse({ ...course, shortDescription: e.target.value })}
            />
          </label>
          <label className="field">
            Giới thiệu chi tiết học phần (HTML)
            <textarea
              rows={5}
              value={course.overviewHtml}
              onChange={(e) => setCourse({ ...course, overviewHtml: e.target.value })}
              style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem' }}
            />
          </label>
        </div>
      )}

      {/* TAB: ADVANCED SETTINGS */}
      {tab === 'advanced' && (
        <div className="panel fields" style={{ minWidth: 0 }}>
          <h2>Cài đặt nâng cao, Coi thi &amp; Trình duyệt thi an toàn (SEB)</h2>
          <div className="field-pair">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={course.invitationOnly}
                onChange={(e) => setCourse({ ...course, invitationOnly: e.target.checked })}
              />
              Chỉ cho phép ghi danh theo danh sách mời
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={course.advancedSettings.enableTimedExams}
                onChange={(e) =>
                  setCourse({
                    ...course,
                    advancedSettings: {
                      ...course.advancedSettings,
                      enableTimedExams: e.target.checked,
                    },
                  })
                }
              />
              Bật chế độ kỳ thi giới hạn thời gian
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={course.advancedSettings.enablePrerequisites}
                onChange={(e) =>
                  setCourse({
                    ...course,
                    advancedSettings: {
                      ...course.advancedSettings,
                      enablePrerequisites: e.target.checked,
                    },
                  })
                }
              />
              Bắt buộc hoàn thành mục tiên quyết trước khi mở mục tiếp theo
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
              <input
                type="checkbox"
                checked={course.gradingPolicy.disableProgressGraph}
                onChange={(e) =>
                  setCourse({
                    ...course,
                    gradingPolicy: {
                      ...course.gradingPolicy,
                      disableProgressGraph: e.target.checked,
                    },
                  })
                }
              />
              Ẩn biểu đồ tiến độ tổng kết trong thời gian thi
            </label>
          </div>

          <label className="field">
            Danh sách mô-đun mở rộng (JSON)
            <textarea
              rows={3}
              value={JSON.stringify(course.advancedSettings.advancedModules)}
              onChange={(e) => {
                try {
                  const arr = JSON.parse(e.target.value);
                  if (Array.isArray(arr))
                    setCourse({
                      ...course,
                      advancedSettings: { ...course.advancedSettings, advancedModules: arr },
                    });
                } catch {}
              }}
              style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem' }}
            />
          </label>

          <div className="field-pair">
            <label className="field">
              Danh sách IP phòng máy được phép thi (cách nhau bởi dấu phẩy)
              <input
                placeholder="VD: 202.191.56.10, 202.191.56.11"
                value={course.advancedSettings.whitelistIps.join(', ')}
                onChange={(e) =>
                  setCourse({
                    ...course,
                    advancedSettings: {
                      ...course.advancedSettings,
                      whitelistIps: e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                    },
                  })
                }
              />
            </label>
            <label className="field">
              Chế độ trộn ngẫu nhiên câu hỏi
              <select
                value={course.advancedSettings.randomization}
                onChange={(e) =>
                  setCourse({
                    ...course,
                    advancedSettings: {
                      ...course.advancedSettings,
                      randomization: e.target.value as
                        | 'always'
                        | 'onreset'
                        | 'per_student'
                        | 'never',
                    },
                  })
                }
              >
                <option value="per_student">Mỗi sinh viên một mã đề cố định</option>
                <option value="always">Luôn trộn đề mới ở mỗi lượt làm</option>
                <option value="onreset">Chỉ trộn đề khi đặt lại lượt làm</option>
                <option value="never">Giữ nguyên thứ tự câu hỏi gốc</option>
              </select>
            </label>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.88rem' }}>
            <input
              type="checkbox"
              checked={course.advancedSettings.sebConfig.enabled}
              onChange={(e) =>
                setCourse({
                  ...course,
                  advancedSettings: {
                    ...course.advancedSettings,
                    sebConfig: {
                      ...course.advancedSettings.sebConfig,
                      enabled: e.target.checked,
                    },
                  },
                })
              }
            />
            Bật bắt buộc Trình duyệt thi an toàn (Safe Exam Browser — SEB) cho các chương thi cuối kỳ
          </label>
        </div>
      )}

      {/* TAB: FILES & UPDATES */}
      {tab === 'files' && (
        <div className="panel fields" style={{ minWidth: 0 }}>
          <h2>Tệp tài liệu đã tải lên &amp; Sao chép đường dẫn</h2>
          {course.uploadedFiles.length === 0 ? (
            <p className="fine">
              Chưa có tệp tài liệu đính kèm.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {course.uploadedFiles.map((f) => (
                <div
                  key={f.name}
                  className="split"
                  style={{
                    padding: '10px 12px',
                    border: '1px solid #e2e8f0',
                    borderRadius: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    <strong>{f.name}</strong>{' '}
                    <small className="fine">
                      ({f.size} · {f.kind})
                    </small>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        void navigator.clipboard?.writeText(f.studioUrl);
                        setStatusMsg(`Đã sao chép đường dẫn nội bộ: ${f.studioUrl}`);
                      }}
                    >
                      Sao chép đường dẫn nội bộ
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        void navigator.clipboard?.writeText(f.webUrl);
                        setStatusMsg(`Đã sao chép đường dẫn Web: ${f.webUrl}`);
                      }}
                    >
                      Sao chép đường dẫn Web
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: TEAM & CONTENT GROUPS */}
      {tab === 'team' && (
        <div className="panel fields" style={{ minWidth: 0 }}>
          <h2>Quản lý Đội ngũ Phụ trách Học phần</h2>
          <div style={{ display: 'grid', gap: 8 }}>
            {course.team.map((m) => (
              <div
                key={m.email}
                className="split"
                style={{
                  padding: '10px 12px',
                  border: '1px solid #e2e8f0',
                  borderRadius: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <strong>{m.name}</strong> · <span className="fine">{m.email}</span>
                </div>
                <div className="actions">
                  <span className="badge">{ROLE_LABELS[m.role] || m.role}</span>
                  {course.team.length > 1 && (
                    <button
                      type="button"
                      className="btn small danger"
                      aria-label={`Xoá ${m.name} khỏi đội ngũ`}
                      onClick={() => {
                        setCourse({
                          ...course,
                          team: course.team.filter((x) => x.email !== m.email),
                        });
                        setStatusMsg(
                          `Đã gỡ ${m.name} khỏi danh sách (nhấn "Lưu toàn bộ học phần" để xác nhận).`,
                        );
                      }}
                    >
                      <Trash2 size={13} /> Xoá
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="field-pair" style={{ marginTop: 8 }}>
            <input
              aria-label="Họ tên giảng viên hoặc trợ giảng"
              className="text-input"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Họ tên giảng viên / trợ giảng..."
            />
            <input
              aria-label="Email trường hoặc đơn vị"
              className="text-input"
              value={teamEmail}
              onChange={(e) => setTeamEmail(e.target.value)}
              placeholder="Email công vụ (@hust.edu.vn / @soditec.vn)..."
            />
            <select
              aria-label="Vai trò phụ trách"
              className="text-input"
              value={teamRole}
              onChange={(e) => setTeamRole(e.target.value as CourseRole)}
            >
              <option value="admin">Quản trị học phần</option>
              <option value="staff">Giảng viên phụ trách</option>
              <option value="ora_ta">Trợ giảng chấm tự luận</option>
            </select>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setErrorMsg('');
                if (!teamEmail.trim() || !teamEmail.includes('@')) {
                  setErrorMsg('Vui lòng nhập địa chỉ email hợp lệ của giảng viên / trợ giảng.');
                  return;
                }
                if (course.team.some((x) => x.email.toLowerCase() === teamEmail.trim().toLowerCase())) {
                  setErrorMsg('Email này đã có trong danh sách đội ngũ phụ trách.');
                  return;
                }
                setCourse({
                  ...course,
                  team: [
                    ...course.team,
                    {
                      email: teamEmail.trim(),
                      name: teamName.trim() || teamEmail.trim(),
                      role: teamRole,
                    },
                  ],
                });
                setTeamEmail('');
                setTeamName('');
                setStatusMsg(
                  'Đã thêm thành viên vào đội ngũ (nhấn "Lưu toàn bộ học phần" để lưu lại).',
                );
              }}
            >
              + Thêm thành viên
            </button>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
