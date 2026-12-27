'use client';

import { useState } from 'react';
import { useUnsavedWarning } from '@/components/useUnsavedWarning';
import { ComponentFields, type LessonOption } from '@/components/lms/StudioUnitEditor';
import {
  Check,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  FolderPlus,
  Layers,
  Plus,
  Save,
  Settings,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { gradingName } from '@/lib/grading-names';
import type { CourseRole, CourseSubsection, LMSCourse, ProblemData, UnitComponent } from '@/lib/lms-types';

type BankQuestion = { id: string; title: string; library: string; problem: ProblemData };

/** The calendar day in Vietnam, for a date input. */
function dayOf(date: string | undefined): string {
  if (!date || !Number.isFinite(Date.parse(date))) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
}
const shortId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

const ROLE_LABELS: Record<CourseRole, string> = {
  admin: 'Quản trị học phần',
  staff: 'Giảng viên phụ trách',
  ora_ta: 'Trợ giảng chấm tự luận',
};

const COMP_TYPE_LABELS: Record<string, string> = {
  html: 'BÀI ĐỌC HTML',
  video: 'VIDEO BÀI GIẢNG',
  roleflip: 'PHÒNG HỌC FEIN',
  problem: 'CÂU HỎI',
  coderunner: 'BÀI LẬP TRÌNH',
  ora: 'TỰ LUẬN',
  pdf: 'SLIDE PDF',
  discussion: 'THẢO LUẬN',
};

export default function StudioClient({
  initialCourses,
  initialCourseId,
  canDeleteCourses,
  lessons,
  bankQuestions,
}: {
  initialCourses: LMSCourse[];
  initialCourseId?: string;
  canDeleteCourses: boolean;
  lessons: LessonOption[];
  bankQuestions: BankQuestion[];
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
  const [editingId, setEditingId] = useState<string | null>(null);

  // `courses` holds the last saved version of each course.
  const saved = courses.find((c) => c.id === course?.id);
  const unsaved = Boolean(course && saved && JSON.stringify(course) !== JSON.stringify(saved));
  useUnsavedWarning(unsaved);
  const mayDiscard = () =>
    !unsaved || window.confirm(`«${course?.title}» có thay đổi chưa lưu. Bỏ các thay đổi này?`);

  function syncActiveCourseBroadcast(id: string) {
    window.dispatchEvent(new CustomEvent('rf-studio-course-change', { detail: { courseId: id } }));
    window.history.replaceState(null, '', '/teacher/studio' + (id ? '?courseId=' + encodeURIComponent(id) : ''));
  }

  function edit(change: (draft: LMSCourse) => void) {
    setStatusMsg('');
    setCourse((c) => {
      if (!c) return c;
      const next = structuredClone(c);
      change(next);
      return next;
    });
  }

  function selectCourse(id: string) {
    const found = courses.find((c) => c.id === id);
    if (found && mayDiscard()) {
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Chưa lưu được học phần. Hãy thử lại.');
        return;
      }
      setCourse(data.course);
      setCourses((prev) => prev.map((c) => (c.id === data.course.id ? data.course : c)));
      setStatusMsg('Đã lưu học phần.');
    } catch {
      setErrorMsg('Mất kết nối tới máy chủ nên chưa lưu được. Thay đổi của bạn vẫn còn trên trang này.');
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
    if (!mayDiscard()) return;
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
      setStatusMsg(`Đã tạo bản nháp ${data.course.title} (${data.course.number}). Học viên chưa thấy học phần này.`);
    } catch {
      setErrorMsg('Mất kết nối tới máy chủ. Hãy thử lại.');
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

  function addUnit(secIdx: number, subIdx: number, title: string, component: Omit<UnitComponent, 'id'>) {
    const id = shortId('comp');
    edit((draft) => {
      if (component.problem) component.problem.locationId = `block-v1:${draft.org}+${draft.number}+${id}`;
      draft.sections[secIdx].subsections[subIdx].units.push({
        id: shortId('unit'),
        title,
        published: false,
        hideFromLearners: false,
        restrictedGroupIds: [],
        components: [{ ...component, id }],
      });
    });
    setEditingId(id);
  }

  function addNew(secIdx: number, subIdx: number, kind: string) {
    if (kind === 'html') {
      addUnit(secIdx, subIdx, 'Bài đọc mới', { type: 'html', title: 'Bài đọc', html: '<p>Nội dung bài đọc.</p>' });
    } else if (kind === 'roleflip') {
      addUnit(secIdx, subIdx, 'Bài giảng cùng Fein', { type: 'roleflip', title: 'Bài giảng tương tác cùng Fein' });
    } else if (kind === 'problem') {
      addUnit(secIdx, subIdx, 'Câu hỏi mới', {
        type: 'problem',
        title: 'Câu hỏi',
        problem: {
          kind: 'multiple_choice',
          locationId: '',
          weight: 1,
          maxAttempts: 3,
          showAnswer: 'never',
          promptHtml: 'Nội dung câu hỏi?',
          choices: ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'],
          correctIndex: 0,
          explanation: '',
        },
      });
    } else {
      const question = bankQuestions.find((q) => q.id === kind);
      if (question) {
        addUnit(secIdx, subIdx, question.title, {
          type: 'problem',
          title: question.title,
          problem: structuredClone(question.problem),
        });
      }
    }
  }

  const contentCount = (sub: CourseSubsection) => sub.units.length;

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
      <div className="panel" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14, minWidth: 0 }}>
        {course && (
        <div className="split" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0, flex: '1 1 280px' }}>
            <Layers size={20} color="#1267d6" />
            <select
              value={selectedId}
              onChange={(e) => selectCourse(e.target.value)}
              aria-label="Chọn học phần để soạn"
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
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => {
                const opening = course.published === false;
                if (!opening && !window.confirm(`Ẩn «${course.title}» khỏi học viên? Học viên đang học sẽ không mở được khoá này.`)) return;
                void saveCourse({ ...course, published: opening });
              }}
            >
              {course.published === false ? <Eye size={14} /> : <EyeOff size={14} />}
              {course.published === false ? 'Xuất bản học phần' : 'Chuyển về bản nháp'}
            </button>
            <button type="button" className="btn primary" disabled={busy || !unsaved} onClick={() => void saveCourse()}>
              <Save size={15} /> {busy ? 'Đang xử lý…' : unsaved ? 'Lưu thay đổi' : 'Đã lưu'}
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
        {statusMsg && <p className="notice" role="status">{statusMsg}</p>}
        {course?.published === false && (
          <p className="fine">Học phần này là bản nháp. Chỉ giảng viên nhìn thấy cho tới khi bạn xuất bản.</p>
        )}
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
            ['advanced', 'Ghi danh & Tính điểm', SlidersHorizontal],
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
                gridTemplateColumns: 'minmax(0, 1fr)',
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
                <button
                  type="button"
                  className="btn small danger"
                  aria-label={`Xoá chương ${sec.title}`}
                  onClick={() => {
                    if (
                      sec.subsections.length === 0 ||
                      window.confirm(`Xoá chương «${sec.title}» cùng ${sec.subsections.length} mục bên trong?`)
                    )
                      edit((d) => void d.sections.splice(sIdx, 1));
                  }}
                >
                  <Trash2 size={13} />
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
                    gridTemplateColumns: 'minmax(0, 1fr)',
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
                          Tính điểm: {gradingName(cat.name)}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`Thêm nội dung vào ${sub.title}`}
                      className="text-input"
                      style={{ flex: '0 1 190px', width: 'auto' }}
                      value=""
                      onChange={(e) => addNew(sIdx, subIdx, e.target.value)}
                    >
                      <option value="">+ Thêm nội dung</option>
                      <option value="html">Bài đọc</option>
                      <option value="roleflip">Bài giảng cùng Fein</option>
                      <option value="problem">Câu hỏi mới</option>
                      {bankQuestions.length > 0 && (
                        <optgroup label="Lấy từ ngân hàng câu hỏi">
                          {bankQuestions.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.title} ({q.library})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <button
                      type="button"
                      className="btn small danger"
                      aria-label={`Xoá mục ${sub.title}`}
                      onClick={() => {
                        if (!contentCount(sub) || window.confirm(`Xoá mục «${sub.title}» cùng ${contentCount(sub)} nội dung bên trong?`))
                          edit((d) => void d.sections[sIdx].subsections.splice(subIdx, 1));
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <label className="field" style={{ flex: '0 1 170px' }}>
                      Thi tính giờ (phút)
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        placeholder="Không giới hạn"
                        value={sub.timedExamMinutes || ''}
                        onChange={(e) => {
                          const minutes = Math.round(Number(e.target.value));
                          edit((d) => {
                            const target = d.sections[sIdx].subsections[subIdx];
                            if (minutes > 0) target.timedExamMinutes = Math.min(1440, minutes);
                            else delete target.timedExamMinutes;
                          });
                        }}
                      />
                    </label>
                    {course.pacing === 'instructor' && (
                      <label className="field" style={{ flex: '0 1 170px' }}>
                        Hạn nộp
                        <input
                          type="date"
                          value={dayOf(sub.dueDate)}
                          onChange={(e) =>
                            edit((d) => {
                              d.sections[sIdx].subsections[subIdx].dueDate = e.target.value || undefined;
                            })
                          }
                        />
                      </label>
                    )}
                    {course.advancedSettings.enablePrerequisites && (
                      <label className="field" style={{ flex: '1 1 220px' }}>
                        Chỉ mở sau khi hoàn thành
                        <select
                          value={sub.prerequisiteSubsectionId || ''}
                          onChange={(e) =>
                            edit((d) => {
                              d.sections[sIdx].subsections[subIdx].prerequisiteSubsectionId = e.target.value || undefined;
                            })
                          }
                        >
                          <option value="">Luôn mở</option>
                          {course.sections
                            .flatMap((s) => s.subsections)
                            .slice(0, course.sections.slice(0, sIdx).reduce((n, s) => n + s.subsections.length, 0) + subIdx)
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.title}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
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
                        gridTemplateColumns: 'minmax(0, 1fr)',
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <div className="split" style={{ flexWrap: 'wrap' }}>
                        <input
                          aria-label={`Tên nội dung ${uIdx + 1}`}
                          className="text-input"
                          style={{ flex: '1 1 200px', width: 'auto', fontWeight: 600 }}
                          value={u.title}
                          onChange={(e) =>
                            edit((d) => {
                              d.sections[sIdx].subsections[subIdx].units[uIdx].title = e.target.value;
                            })
                          }
                        />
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
                            <Check size={13} /> {u.published ? 'Đang hiện' : 'Đang ẩn'}
                          </button>
                          <button
                            type="button"
                            className="btn small danger"
                            aria-label={`Xoá ${u.title}`}
                            onClick={() => {
                              if (window.confirm(`Xoá «${u.title}»? Điểm học viên đã đạt ở nội dung này sẽ không còn được tính.`))
                                edit((d) => void d.sections[sIdx].subsections[subIdx].units.splice(uIdx, 1));
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                      {u.components.map((comp, compIdx) => (
                        <div key={comp.id} style={{ fontSize: '0.82rem', color: '#475569', minWidth: 0 }}>
                          <div className="split" style={{ flexWrap: 'wrap' }}>
                            <span style={{ overflowWrap: 'anywhere' }}>
                              • [{COMP_TYPE_LABELS[comp.type] || comp.type.toUpperCase()}] {comp.title}
                            </span>
                            <button
                              type="button"
                              className="btn small"
                              aria-expanded={editingId === comp.id}
                              onClick={() => setEditingId(editingId === comp.id ? null : comp.id)}
                            >
                              {editingId === comp.id ? 'Đóng' : 'Sửa nội dung'}
                            </button>
                          </div>
                          {editingId === comp.id && (
                            <div style={{ marginTop: 10 }}>
                              <ComponentFields
                                component={comp}
                                lessons={lessons}
                                onChange={(next) =>
                                  edit((d) => {
                                    d.sections[sIdx].subsections[subIdx].units[uIdx].components[compIdx] = next;
                                  })
                                }
                              />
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
              Ngày bắt đầu
              <input
                type="date"
                value={dayOf(course.startDate)}
                onChange={(e) => setCourse({ ...course, startDate: e.target.value })}
              />
            </label>
            <label className="field">
              Ngày kết thúc (có thể để trống)
              <input
                type="date"
                value={dayOf(course.endDate)}
                onChange={(e) => setCourse({ ...course, endDate: e.target.value })}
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
          <h2>Ghi danh và tính điểm</h2>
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

          <div className="field-pair">
            <label className="field">
              Hạn cuối ghi danh (có thể để trống)
              <input
                type="date"
                value={dayOf(course.enrollmentEnd)}
                onChange={(e) =>
                  setCourse({ ...course, enrollmentEnd: e.target.value ? `${e.target.value}T23:59:59+07:00` : '' })
                }
              />
            </label>
            <label className="field">
              Điểm đạt chứng chỉ (%)
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(course.gradingPolicy.passCutoff * 100)}
                onChange={(e) =>
                  edit((d) => {
                    d.gradingPolicy.passCutoff = Math.min(100, Math.max(0, Number(e.target.value) || 0)) / 100;
                  })
                }
              />
            </label>
          </div>
          <h3>Trọng số các nhóm điểm</h3>
          <p className="fine">Nhóm chưa có bài nào sẽ không được tính, nên tổng không bắt buộc phải bằng 100.</p>
          <div className="field-pair">
            {course.gradingPolicy.categories.map((cat, i) => (
              <label className="field" key={cat.id}>
                {gradingName(cat.name)}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={cat.weight}
                  onChange={(e) =>
                    edit((d) => {
                      d.gradingPolicy.categories[i].weight = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                    })
                  }
                />
              </label>
            ))}
          </div>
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
                          `Đã gỡ ${m.name} khỏi danh sách. Bấm «Lưu thay đổi» để xác nhận.`,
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
                  'Đã thêm thành viên vào đội ngũ. Bấm «Lưu thay đổi» để lưu lại.',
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
