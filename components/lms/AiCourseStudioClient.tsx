'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  CirclePlay,
  Clock3,
  FilePenLine,
  FileUp,
  Flag,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import type {
  AuthoredLectureDraft,
  CourseBlueprint,
  CourseGenerationJob,
} from '@/lib/course-generator';
import { stamp, type Lesson } from '@/lib/types';
import { message } from '@/components/api';
import { WhiteboardStage } from '@/components/WhiteboardStage';

type HydratedLesson = Lesson & { transcriptDirty?: boolean };

const PIPELINE_STEPS = [
  { key: 'plan', label: '1. Đề xuất chương & bài' },
  { key: 'script', label: '2. Duyệt lời giảng' },
  { key: 'voice', label: '3. Lồng tiếng & bảng trắng' },
  { key: 'publish', label: '4. Xuất bản' },
] as const;

const JOB_STATUS_LABELS: Record<CourseGenerationJob['status'], string> = {
  planning: 'Đang phân tích đề cương',
  plan_review: 'Chờ duyệt chương',
  scripting: 'Đang viết lời giảng',
  script_review: 'Chờ duyệt lời giảng',
  voicing: 'Đang lồng tiếng',
  completed: 'Đã hoàn tất',
  failed: 'Cần kiểm tra lại',
};

const BOARD_LAYOUT_LABELS: Record<string, string> = {
  notes: 'Trình bày từng dòng',
  illustration: 'Minh hoạ trực quan (Giỏ đồ / Tập hợp)',
  graph: 'Đồ thị hàm số & trục toạ độ',
  diagram_graph: 'Đồ thị đỉnh – cạnh / Cây',
  flow: 'Sơ đồ luồng bước',
  compare: 'So sánh 2 cột',
  code: 'Khung mã lệnh',
};

const ACTION_TYPE_LABELS: Record<string, string> = {
  write: 'Viết dòng chữ',
  node: 'Vẽ ô sơ đồ',
  left: 'Viết cột trái',
  right: 'Viết cột phải',
  code: 'Viết dòng mã',
  draw_container: 'Vẽ giỏ đồ / xe đẩy / tập hợp',
  draw_item: 'Vẽ vật thể / phần tử (hoa quả, sách...)',
  plot_axes: 'Vẽ hệ trục toạ độ Oxy',
  plot_curve: 'Vẽ đường cong hàm số',
  plot_point: 'Vẽ điểm toạ độ / vectơ',
  plot_bar: 'Vẽ cột biểu đồ',
  graph_vertex: 'Vẽ đỉnh đồ thị / nút cây',
  graph_edge: 'Nối cạnh đồ thị',
  circle: 'Khoanh tròn nhấn mạnh',
  underline: 'Gạch chân trọng tâm',
  highlight: 'Tô sáng bút dạ',
  note: 'Ghi chú bên lề',
  none: 'Giảng giải mở rộng',
};

function formatShortTitle(title: string, max = 34): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

function currentStageIndex(status?: CourseGenerationJob['status']): number {
  if (!status || status === 'planning' || status === 'plan_review') return 0;
  if (status === 'scripting' || status === 'script_review') return 1;
  if (status === 'voicing') return 2;
  if (status === 'completed') return 3;
  return 0;
}

export default function AiCourseStudioClient({
  initialJobs,
}: {
  initialJobs: CourseGenerationJob[];
}) {
  const searchParams = useSearchParams();
  const requestedJobId = searchParams.get('job');

  const [jobs, setJobs] = useState<CourseGenerationJob[]>(initialJobs);
  const [selectedJobId, setSelectedJobId] = useState<string>(
    requestedJobId || initialJobs[0]?.id || 'new',
  );
  const [activeLessons, setActiveLessons] = useState<HydratedLesson[]>([]);
  const [previewLessonId, setPreviewLessonId] = useState<string | null>(null);

  // Editable states for Gate 1 (Plan) & Gate 2 (Scripts)
  const [editablePlan, setEditablePlan] = useState<CourseBlueprint | null>(null);
  const [editableScripts, setEditableScripts] = useState<AuthoredLectureDraft[]>([]);
  const [selectedScriptIdx, setSelectedScriptIdx] = useState(0);

  // Upload form states
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [customTitle, setCustomTitle] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [lessonCountMode, setLessonCountMode] = useState<'auto' | 'custom'>('auto');
  const [customCount, setCustomCount] = useState('24');
  const [extraNotes, setExtraNotes] = useState('');
  const [autonomousMode, setAutonomousMode] = useState(true);
  const [autoPublishDone, setAutoPublishDone] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [approving, setApproving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (requestedJobId) setSelectedJobId(requestedJobId);
  }, [requestedJobId]);

  const activeJob =
    selectedJobId === 'new'
      ? null
      : jobs.find((j) => j.id === selectedJobId) || null;

  const loadJobDetail = useCallback(async (jobId: string, syncEditors = false) => {
    if (!jobId) return;
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(jobId)}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        job: CourseGenerationJob;
        draftScripts: AuthoredLectureDraft[];
        lessons: HydratedLesson[];
      };
      setJobs((prev) => {
        const exists = prev.some((p) => p.id === data.job.id);
        return exists
          ? prev.map((p) => (p.id === data.job.id ? data.job : p))
          : [data.job, ...prev];
      });
      setActiveLessons(data.lessons);

      if (data.job.proposedPlan) {
        setEditablePlan((prev) =>
          syncEditors || !prev || prev.code !== data.job.proposedPlan?.code
            ? structuredClone(data.job.proposedPlan!)
            : prev,
        );
      }
      if (data.draftScripts?.length) {
        setEditableScripts((prev) =>
          syncEditors || prev.length !== data.draftScripts.length
            ? structuredClone(data.draftScripts)
            : prev,
        );
      }
    } catch {
      // Non-blocking poll
    }
  }, []);

  useEffect(() => {
    if (!activeJob?.id) return;
    setEditablePlan(activeJob.proposedPlan ? structuredClone(activeJob.proposedPlan) : null);
    setEditableScripts([]);
    setSelectedScriptIdx(0);
    void loadJobDetail(activeJob.id, true);
  }, [activeJob?.id, loadJobDetail]);

  useEffect(() => {
    if (!activeJob?.id) return;
    const isRunning =
      activeJob.status === 'planning' ||
      activeJob.status === 'scripting' ||
      activeJob.status === 'voicing';
    if (isRunning) {
      let cancelled = false;
      const jobId = activeJob.id;

      // 1. Fast UI progress polling (every 2s)
      const timer = setInterval(() => {
        void loadJobDetail(jobId, true);
      }, 2000);

      // 2. Long-lived Cloud Run CPU keep-alive worker loop (prevents serverless CPU throttling!)
      const pumpWorker = async () => {
        while (!cancelled) {
          try {
            const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(jobId)}/work`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'work' }),
              cache: 'no-store',
            });
            if (!res.ok) break;
            const data = (await res.json().catch(() => null)) as { job?: CourseGenerationJob } | null;
            if (cancelled) break;
            await loadJobDetail(jobId, true);
            const st = data?.job?.status;
            if (!st || (st !== 'planning' && st !== 'scripting' && st !== 'voicing')) {
              break;
            }
          } catch {
            if (cancelled) break;
            await new Promise((r) => setTimeout(r, 2500));
          }
        }
      };
      void pumpWorker();

      return () => {
        cancelled = true;
        clearInterval(timer);
      };
    } else {
      window.dispatchEvent(new CustomEvent('rf-auth-change'));
    }
  }, [activeJob?.id, activeJob?.status, loadJobDetail]);

  async function resumeInterruptedJob() {
    if (!activeJob) return;
    setApproving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(activeJob.id)}/work`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resume' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Chưa thể khôi phục tiến trình.');
      await loadJobDetail(activeJob.id, true);
      setNotice('Đã khôi phục tiến trình! Hệ thống tiếp tục xử lý ngay từ bài giảng đang dở.');
    } catch (err) {
      setError(message(err));
    } finally {
      setApproving(false);
    }
  }

  async function repairCourseAudio() {
    if (!activeJob) return;
    setApproving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(activeJob.id)}/work`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'repair_audio' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Chưa thể lồng tiếng lại khoá học.');
      await loadJobDetail(activeJob.id, true);
      setNotice('Đang lồng tiếng lại & đồng bộ chuẩn âm thanh MP3 100% cho toàn bộ bài giảng!');
    } catch (err) {
      setError(message(err));
    } finally {
      setApproving(false);
    }
  }

  async function startPlanning(e: React.FormEvent) {
    e.preventDefault();
    if (!pdfFile) {
      setError('Vui lòng chọn tệp đề cương PDF (Syllabus) trước khi bắt đầu.');
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const form = new FormData();
      form.set('syllabus', pdfFile);
      form.set('lessonCount', lessonCountMode === 'auto' ? 'auto' : customCount);
      if (autonomousMode) form.set('autonomous', '1');
      if (autonomousMode && autoPublishDone) form.set('autoPublish', '1');
      if (customTitle.trim()) form.set('title', customTitle.trim());
      if (courseCode.trim()) form.set('courseCode', courseCode.trim());
      if (extraNotes.trim()) form.set('extraNotes', extraNotes.trim());

      const res = await fetch('/api/teacher/ai-course', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể phân tích đề cương.');

      const created = data.job as CourseGenerationJob;
      setJobs((prev) => [created, ...prev]);
      setSelectedJobId(created.id);
      setEditablePlan(null);
      setEditableScripts([]);
      setActiveLessons([]);
      setNotice(
        autonomousMode
          ? 'Đã bật Autonomous: hệ thống tự động lập đề cương, vẽ bảng trắng và lồng tiếng trọn bộ khoá học từ đầu đến cuối!'
          : 'Đang phân tích đề cương PDF…',
      );
    } catch (err) {
      setError(message(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function approvePlanAndWriteScripts() {
    if (!activeJob || !editablePlan) return;
    setApproving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(activeJob.id)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: 'plan', plan: editablePlan }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể duyệt đề cương.');
      setJobs((prev) => prev.map((j) => (j.id === data.job.id ? data.job : j)));
      setNotice('Đã duyệt cấu trúc. Đang soạn lời giảng và bảng trắng…');
    } catch (err) {
      setError(message(err));
    } finally {
      setApproving(false);
    }
  }

  async function approveScriptsAndRunVbee() {
    if (!activeJob || !editableScripts.length) return;
    setApproving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(activeJob.id)}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stage: 'scripts',
          draftScripts: editableScripts,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể bắt đầu lồng tiếng.');
      setJobs((prev) => prev.map((j) => (j.id === data.job.id ? data.job : j)));
      setNotice('Đã duyệt lời giảng. Đang lồng tiếng và dựng bảng trắng…');
    } catch (err) {
      setError(message(err));
    } finally {
      setApproving(false);
    }
  }

  async function publishCourse() {
    if (!activeJob) return;
    setPublishing(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/teacher/ai-course/${encodeURIComponent(activeJob.id)}`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chưa thể xuất bản khoá học.');
      await loadJobDetail(activeJob.id, true);
      setNotice(
        `Đã xuất bản toàn bộ ${data.publishedCount} bài giảng! Khoá học hiện đã mở công khai trên Trang chủ để sinh viên ghi danh.`,
      );
    } catch (err) {
      setError(message(err));
    } finally {
      setPublishing(false);
    }
  }

  function selectFirstNLectures(limit: number | null) {
    if (!editablePlan) return;
    let seen = 0;
    setEditablePlan({
      ...editablePlan,
      chapters: editablePlan.chapters.map((ch) => ({
        ...ch,
        lessons: ch.lessons.map((l) => {
          seen++;
          return { ...l, included: limit === null ? true : seen <= limit };
        }),
      })),
    });
  }

  const selectedLectureCount = editablePlan
    ? editablePlan.chapters.reduce(
        (sum, c) => sum + c.lessons.filter((l) => l.included !== false).length,
        0,
      )
    : 0;

  const chaptersMap = new Map<string, HydratedLesson[]>();
  for (const lesson of activeLessons) {
    const ch = lesson.chapterTitle || 'Chương 1';
    const list = chaptersMap.get(ch) || [];
    list.push(lesson);
    chaptersMap.set(ch, list);
  }

  const allPublished = activeLessons.length > 0 && activeLessons.every((l) => l.published);
  const anyTranscriptDirty = activeLessons.some((l) => l.transcriptDirty);
  const stepIdx = currentStageIndex(activeJob?.status);
  const activeScript = editableScripts[selectedScriptIdx] || editableScripts[0];

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {/* Clean 4-Step Pipeline Header + Job Switcher */}
      <div
        className="panel"
        style={{
          padding: '14px 18px',
          display: 'grid',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
          }}
        >
          {PIPELINE_STEPS.map((st, idx) => {
            const done = activeJob ? idx < stepIdx || activeJob.status === 'completed' : false;
            const active = activeJob ? idx === stepIdx && activeJob.status !== 'completed' : idx === 0;
            return (
              <div
                key={st.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  minWidth: 0,
                  fontSize: '0.82rem',
                  fontWeight: active ? 600 : 500,
                  color: done ? '#15803d' : active ? '#1267d6' : '#52637a',
                }}
              >
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: done
                      ? 'rgba(22,163,74,0.15)'
                      : active
                        ? '#1267d6'
                        : '#edf2f8',
                    color: done ? '#15803d' : active ? '#ffffff' : '#52637a',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  {done ? '✓' : idx + 1}
                </span>
                <span style={{ minWidth: 0 }}>{st.label}</span>
              </div>
            );
          })}
        </div>

        {jobs.length > 0 && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              borderTop: '1px solid var(--apple-line)',
              paddingTop: 10,
            }}
          >
            <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: '0.84rem', fontWeight: 600 }}>
              <span>Tiến trình khoá học AI ({jobs.length}):</span>
              <select
                aria-label="Chọn tiến trình khoá học AI"
                value={selectedJobId}
                onChange={(e) => setSelectedJobId(e.target.value)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(11,59,102,0.16)',
                  background: '#ffffff',
                  fontWeight: 500,
                  maxWidth: '100%',
                }}
              >
                <option value="new">+ Tải đề cương PDF mới (Bước 1)</option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.courseTitle} — {JOB_STATUS_LABELS[j.status] || j.status}
                  </option>
                ))}
              </select>
            </label>
            {selectedJobId !== 'new' && (
              <button
                type="button"
                className="btn small"
                onClick={() => setSelectedJobId('new')}
              >
                <Plus size={14} /> Tạo khoá học PDF mới
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="notice">{notice}</p>}

      {/* Step 1 Upload Form */}
      {!activeJob && (
      <div style={{ maxWidth: 720 }}>
        <form className="panel fields" noValidate onSubmit={startPlanning}>
          <div>
            <h2>Tải lên đề cương PDF</h2>
          </div>

          <label className="sd-ai-dropzone" style={{ cursor: 'pointer', position: 'relative' }}>
            <FileUp size={26} style={{ margin: '0 auto', color: 'var(--apple-blue)' }} />
            <strong style={{ fontSize: '0.94rem' }}>
              {pdfFile ? `Đã chọn: ${pdfFile.name}` : 'Chọn tệp đề cương (.PDF)'}
            </strong>
            <span className="fine">
              {pdfFile
                ? `${(pdfFile.size / (1024 * 1024)).toFixed(2)} MB`
                : 'Tối đa 20 MB'}
            </span>
            <span className="btn small" style={{ margin: '6px auto 0', width: 'fit-content' }}>
              {pdfFile ? 'Đổi tệp khác' : 'Chọn tệp PDF'}
            </span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              aria-label="Tệp đề cương PDF"
              onChange={(e) => {
                setPdfFile(e.target.files?.[0] || null);
                setError('');
              }}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
            />
          </label>

          <div className="field-pair">
            <label className="field">
              Tên khoá học (tuỳ chọn)
              <input
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Tự rút từ đề cương nếu để trống"
              />
            </label>
            <label className="field">
              Mã học phần (tuỳ chọn)
              <input
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                placeholder="VD: IT3160"
              />
            </label>
          </div>

          <div className="field-pair">
            <div className="field">
              <span>Số lượng bài giảng</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  aria-label="Chế độ số bài giảng"
                  value={lessonCountMode}
                  onChange={(e) => setLessonCountMode(e.target.value as 'auto' | 'custom')}
                >
                  <option value="auto">Tự động theo đề cương (20–30 bài)</option>
                  <option value="custom">Tuỳ chọn số bài</option>
                </select>
                {lessonCountMode === 'custom' && (
                  <input
                    type="number"
                    min={1}
                    max={30}
                    aria-label="Số bài cụ thể"
                    value={customCount}
                    onChange={(e) => setCustomCount(e.target.value)}
                    style={{ width: 88 }}
                  />
                )}
              </div>
            </div>

            <label className="field">
              Ghi chú sư phạm (tuỳ chọn)
              <input
                value={extraNotes}
                onChange={(e) => setExtraNotes(e.target.value)}
                placeholder="VD: Giảng kỹ trực giác và ví dụ thực tế…"
              />
            </label>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              border: autonomousMode ? '1.5px solid rgba(2, 132, 199, 0.4)' : '1px solid rgba(11, 59, 102, 0.14)',
              background: autonomousMode ? 'rgba(240, 249, 255, 0.78)' : '#f8fafc',
              display: 'grid',
              gap: 8,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontWeight: 600, color: '#0b3b66' }}>
              <input
                type="checkbox"
                checked={autonomousMode}
                onChange={(e) => setAutonomousMode(e.target.checked)}
                style={{ width: 18, height: 18, accentColor: '#0284c7' }}
              />
              <span>Autonomous · Tự động tạo trọn bộ video từ đầu đến cuối (không cần trực duyệt)</span>
            </label>
            <span className="fine" style={{ paddingLeft: 28 }}>
              Sau khi hoàn tất toàn bộ video, bạn vẫn có thể chỉnh sửa tự do mọi kịch bản, hình vẽ bảng trắng, điểm dừng và cập nhật lại video bất cứ lúc nào.
            </span>
            {autonomousMode && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  paddingLeft: 28,
                  fontSize: '0.84rem',
                  color: '#334155',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={autoPublishDone}
                  onChange={(e) => setAutoPublishDone(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: '#0284c7' }}
                />
                <span>Tự động xuất bản khoá học ngay khi dựng xong toàn bộ bài giảng</span>
              </label>
            )}
          </div>

          <button type="submit" className="btn primary" disabled={submitting}>
            {submitting ? <Loader2 size={16} /> : <Sparkles size={16} />}
            {submitting
              ? 'Đang khởi tạo…'
              : autonomousMode
                ? 'Khởi chạy Autonomous tạo trọn bộ khoá học'
                : 'Phân tích đề cương'}
          </button>
        </form>
      </div>
      )}

      {/* Active Job Workspace */}
      {activeJob && (
        <section className="sd-job-card" aria-label="Không gian duyệt và xuất bản khoá học">
          <div className="split">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  className={
                    'badge ' +
                    (activeJob.status === 'completed'
                      ? 'green'
                      : activeJob.status === 'plan_review' || activeJob.status === 'script_review'
                        ? 'amber'
                        : '')
                  }
                >
                  {activeJob.status === 'plan_review'
                    ? 'Chờ duyệt chương & bài'
                    : activeJob.status === 'script_review'
                      ? 'Chờ duyệt lời giảng'
                      : activeJob.status === 'completed'
                        ? 'Đã hoàn tất'
                        : activeJob.status === 'failed'
                          ? 'Gặp lỗi'
                          : 'Đang xử lý…'}
                </span>
              </div>
              <h2 style={{ marginTop: 8, fontSize: '1.35rem', fontWeight: 600 }}>
                {activeJob.courseTitle}
              </h2>
              <p className="fine" style={{ marginTop: 4 }}>
                {activeJob.currentStep}
              </p>
            </div>

            {activeJob.status === 'failed' && (
              <div className="actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={approving}
                  onClick={() => void resumeInterruptedJob()}
                >
                  {approving ? <Loader2 size={16} /> : <RotateCcw size={16} />}
                  {approving ? 'Đang khôi phục…' : 'Tiếp tục từ bài đang dở'}
                </button>
              </div>
            )}

            {activeJob.status === 'completed' && (
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  disabled={approving}
                  onClick={() => void repairCourseAudio()}
                  title="Tạo lại toàn bộ file âm thanh MP3 đồng nhất cho tất cả bài trong khoá học"
                >
                  {approving ? <Loader2 size={15} /> : <Mic size={15} />}
                  {approving ? 'Đang lồng tiếng lại…' : 'Lồng tiếng lại tất cả bài'}
                </button>
                {activeJob.courseId && (
                  <Link href={'/courses/' + encodeURIComponent(activeJob.courseId)} className="btn">
                    Xem khoá học <ArrowRight size={15} />
                  </Link>
                )}
                {allPublished ? (
                  <span className="badge green" style={{ padding: '8px 14px', fontSize: '0.84rem' }}>
                    <CheckCircle2 size={15} /> Đã hiển thị trên Trang chủ
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={publishing || anyTranscriptDirty}
                    onClick={() => void publishCourse()}
                  >
                    <Check size={16} />
                    {publishing ? 'Đang xuất bản…' : 'Xuất bản lên Trang chủ'}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="sd-progress-bar">
            <i style={{ width: `${Math.max(5, activeJob.percent)}%` }} />
          </div>

          {/* ============================================================
              GATE 1 UI: TEACHER REVIEWS & APPROVES CHAPTERS + LECTURES
             ============================================================ */}
          {activeJob.status === 'plan_review' && editablePlan && (
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="split" style={{ background: '#f5f5f7', padding: '12px 16px', borderRadius: 14 }}>
                <div>
                  <strong>Cổng 1 · Kiểm tra &amp; Chỉnh sửa Đề cương Bài giảng</strong>
                  <p className="fine">
                    Đang chọn <strong>{selectedLectureCount}</strong> bài giảng trên{' '}
                    {editablePlan.chapters.length} chương. Bạn có thể chọn tất cả hoặc chọn 10 bài đầu
                    để tạo kịch bản ngay.
                  </p>
                </div>
                <div className="actions">
                  <button type="button" className="btn small" onClick={() => selectFirstNLectures(null)}>
                    Chọn tất cả
                  </button>
                  <button type="button" className="btn small" onClick={() => selectFirstNLectures(10)}>
                    Chọn 10 bài đầu
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() =>
                      setEditablePlan({
                        ...editablePlan,
                        chapters: [
                          ...editablePlan.chapters,
                          {
                            id: 'chap-' + crypto.randomUUID().slice(0, 6),
                            title: `Chương ${editablePlan.chapters.length + 1}: Chủ đề mới`,
                            lessons: [
                              {
                                id: 'lec-' + crypto.randomUUID().slice(0, 6),
                                title: 'Bài giảng mới',
                                summary: 'Lý thuyết chi tiết và ví dụ thực hành.',
                                keyTopics: ['Khái niệm', 'Ví dụ'],
                                included: true,
                              },
                            ],
                          },
                        ],
                      })
                    }
                  >
                    <Plus size={14} /> Thêm chương
                  </button>
                </div>
              </div>

              <div className="field-pair">
                <label className="field">
                  Tên khoá học
                  <input
                    value={editablePlan.title}
                    onChange={(e) => setEditablePlan({ ...editablePlan, title: e.target.value })}
                  />
                </label>
                <label className="field">
                  Mã môn học
                  <input
                    value={editablePlan.code}
                    onChange={(e) => setEditablePlan({ ...editablePlan, code: e.target.value })}
                  />
                </label>
              </div>

              {editablePlan.chapters.map((chap, cIdx) => (
                <div className="sd-chapter-box" key={chap.id}>
                  <div className="split">
                    <input
                      value={chap.title}
                      aria-label={`Tên chương ${cIdx + 1}`}
                      onChange={(e) => {
                        const next = structuredClone(editablePlan);
                        next.chapters[cIdx].title = e.target.value;
                        setEditablePlan(next);
                      }}
                      style={{ fontWeight: 600, flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        const next = structuredClone(editablePlan);
                        next.chapters[cIdx].lessons.push({
                          id: 'lec-' + crypto.randomUUID().slice(0, 6),
                          title: `Bài mới ${next.chapters[cIdx].lessons.length + 1}`,
                          summary: 'Lý thuyết trọng tâm và ví dụ minh hoạ.',
                          keyTopics: ['Khái niệm chính', 'Ví dụ'],
                          included: true,
                        });
                        setEditablePlan(next);
                      }}
                    >
                      <Plus size={13} /> Thêm bài
                    </button>
                  </div>

                  {chap.lessons.map((lec, lIdx) => (
                    <div
                      key={lec.id}
                      className="sd-lesson-row"
                      style={{ opacity: lec.included === false ? 0.55 : 1 }}
                    >
                      <label style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 280px' }}>
                        <input
                          type="checkbox"
                          checked={lec.included !== false}
                          onChange={(e) => {
                            const next = structuredClone(editablePlan);
                            next.chapters[cIdx].lessons[lIdx].included = e.target.checked;
                            setEditablePlan(next);
                          }}
                          style={{ width: 18, height: 18, accentColor: '#0071e3' }}
                        />
                        <div style={{ display: 'grid', gap: 6, flex: 1 }}>
                          <input
                            value={lec.title}
                            aria-label={`Tên bài ${cIdx + 1}.${lIdx + 1}`}
                            onChange={(e) => {
                              const next = structuredClone(editablePlan);
                              next.chapters[cIdx].lessons[lIdx].title = e.target.value;
                              setEditablePlan(next);
                            }}
                            style={{ fontWeight: 600 }}
                          />
                          <input
                            value={lec.summary}
                            aria-label={`Tóm tắt bài ${cIdx + 1}.${lIdx + 1}`}
                            onChange={(e) => {
                              const next = structuredClone(editablePlan);
                              next.chapters[cIdx].lessons[lIdx].summary = e.target.value;
                              setEditablePlan(next);
                            }}
                            style={{ fontSize: '0.82rem', color: '#6e6e73' }}
                          />
                        </div>
                      </label>

                      <button
                        type="button"
                        className="btn small danger"
                        aria-label="Xoá bài này"
                        onClick={() => {
                          const next = structuredClone(editablePlan);
                          next.chapters[cIdx].lessons.splice(lIdx, 1);
                          setEditablePlan(next);
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              ))}

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={approving || selectedLectureCount < 1}
                  onClick={() => void approvePlanAndWriteScripts()}
                >
                  {approving ? <Loader2 size={16} /> : <Check size={16} />}
                  {approving
                    ? 'Đang tạo lời giảng…'
                    : `Duyệt cấu trúc (${selectedLectureCount} bài) & Tạo lời giảng`}
                </button>
              </div>
            </div>
          )}

          {/* ============================================================
              GATE 2 UI: TEACHER REVIEWS & EDITS SCRIPTS BEFORE VBEE
             ============================================================ */}
          {activeJob.status === 'script_review' && editableScripts.length > 0 && activeScript && (
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="split" style={{ background: '#f5f5f7', padding: '12px 16px', borderRadius: 14 }}>
                <div>
                  <strong>Duyệt &amp; chỉnh sửa lời giảng ({editableScripts.length} bài)</strong>
                </div>
              </div>

              {/* Lecture selector tabs */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {editableScripts.map((sc, idx) => {
                  const words = sc.script.boards.reduce(
                    (s, b) => s + b.steps.reduce((a, st) => a + st.narration.split(/\s+/).length, 0),
                    0,
                  );
                  return (
                    <button
                      key={sc.lectureId}
                      type="button"
                      className={'btn small' + (idx === selectedScriptIdx ? ' primary' : '')}
                      onClick={() => setSelectedScriptIdx(idx)}
                    >
                      Bài {idx + 1}: {formatShortTitle(sc.title, 34)} (~{Math.max(1, Math.round(words / 180))}p)
                    </button>
                  );
                })}
              </div>

              {/* Selected lecture board-by-board script editor */}
              <div className="sd-chapter-box" style={{ background: '#ffffff' }}>
                <div className="field-pair">
                  <label className="field">
                    Tiêu đề bài giảng
                    <input
                      value={activeScript.title}
                      onChange={(e) => {
                        const next = structuredClone(editableScripts);
                        next[selectedScriptIdx].title = e.target.value;
                        setEditableScripts(next);
                      }}
                    />
                  </label>
                  <label className="field">
                    Thuộc chương
                    <input value={activeScript.chapterTitle} readOnly />
                  </label>
                </div>

                {activeScript.script.boards.map((board, bIdx) => (
                  <details
                    key={bIdx}
                    open={bIdx === 0}
                    style={{
                      border: '1px solid var(--apple-line)',
                      borderRadius: 12,
                      padding: '10px 14px',
                      background: '#fafafa',
                    }}
                  >
                    <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.9rem' }}>
                      Bảng {bIdx + 1} · [
                      {board.kind === 'example'
                        ? 'VÍ DỤ'
                        : board.kind === 'summary'
                          ? 'TÓM TẮT'
                          : 'LÝ THUYẾT'}{' '}
                      · {BOARD_LAYOUT_LABELS[board.layout] || board.layout}] {board.title} ({board.steps.length} bước)
                    </summary>
                    <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                      {board.steps.map((st, sIdx) => (
                        <div
                          key={sIdx}
                          style={{
                            background: '#ffffff',
                            border: '1px solid var(--apple-line)',
                            borderRadius: 10,
                            padding: 10,
                            display: 'grid',
                            gap: 6,
                          }}
                        >
                          <div className="split" style={{ fontSize: '0.76rem', color: '#6e6e73' }}>
                            <span>
                              Bước {sIdx + 1} · Thao tác bảng trắng:{' '}
                              <strong>{ACTION_TYPE_LABELS[st.action.type] || st.action.type}</strong>
                            </span>
                            {st.action.text !== undefined && (
                              <input
                                value={st.action.text}
                                aria-label={`Chữ viết trên bảng ${bIdx + 1}.${sIdx + 1}`}
                                onChange={(e) => {
                                  const next = structuredClone(editableScripts);
                                  next[selectedScriptIdx].script.boards[bIdx].steps[sIdx].action.text =
                                    e.target.value;
                                  setEditableScripts(next);
                                }}
                                placeholder="Từ khoá viết lên bảng…"
                                style={{ maxWidth: 340, padding: '4px 8px', fontSize: '0.8rem' }}
                              />
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={st.narration}
                            aria-label={`Lời giảng bảng ${bIdx + 1} bước ${sIdx + 1}`}
                            onChange={(e) => {
                              const next = structuredClone(editableScripts);
                              next[selectedScriptIdx].script.boards[bIdx].steps[sIdx].narration =
                                e.target.value;
                              setEditableScripts(next);
                            }}
                            style={{ fontSize: '0.86rem' }}
                          />
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={approving}
                  onClick={() => void approveScriptsAndRunVbee()}
                >
                  {approving ? <Loader2 size={16} /> : <Mic size={16} />}
                  {approving
                    ? 'Đang lồng tiếng…'
                    : `Duyệt lời giảng (${editableScripts.length} bài) & Lồng tiếng`}
                </button>
              </div>
            </div>
          )}

          {anyTranscriptDirty && (
            <div className="error" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={16} />
              <span>
                Có bài học đã sửa lời giảng sau khi lồng tiếng. Hãy mở bài đó và bấm{' '}
                <strong>Tạo lại toàn bộ video</strong> trước khi xuất bản.
              </span>
            </div>
          )}

          {Array.from(chaptersMap.entries()).map(([chapterTitle, chapterLessons]) => (
            <div className="sd-chapter-box" key={chapterTitle}>
              <div className="split">
                <strong style={{ fontSize: '0.98rem' }}>{chapterTitle}</strong>
                <span className="fine">{chapterLessons.length} bài giảng</span>
              </div>

              {chapterLessons.map((lesson) => {
                const isPreviewing = previewLessonId === lesson.id;
                return (
                  <div key={lesson.id} style={{ display: 'grid', gap: 10 }}>
                    <div className="sd-lesson-row">
                      <div style={{ display: 'grid', gap: 4 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '0.95rem' }}>{lesson.title}</strong>
                          <span className={'badge ' + (lesson.published ? 'green' : 'amber')}>
                            {lesson.published ? 'Đã xuất bản' : 'Bản nháp'}
                          </span>
                          {lesson.transcriptDirty && (
                            <span
                              className="badge"
                              style={{ background: 'rgba(255,59,48,0.12)', color: '#b42318' }}
                            >
                              Cần cập nhật giọng đọc
                            </span>
                          )}
                        </div>
                        <div className="sd-lesson-meta" style={{ marginBottom: 0 }}>
                          <span>
                            <Clock3 size={13} /> {stamp(lesson.duration)}
                          </span>
                          <span>
                            <Flag size={13} /> {lesson.checkpoints.length} điểm dừng Fein
                          </span>
                          <span>
                            <Video size={13} />{' '}
                            {lesson.whiteboard?.boards.length ?? lesson.segments.length} bảng trắng
                          </span>
                        </div>
                      </div>

                      <div className="actions">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setPreviewLessonId(isPreviewing ? null : lesson.id)}
                        >
                          <CirclePlay size={14} /> {isPreviewing ? 'Đóng bảng trắng' : 'Mở thử bảng trắng'}
                        </button>
                        <Link href={'/teacher/edit/' + lesson.id} className="btn small">
                          <FilePenLine size={14} /> Chỉnh sửa toàn diện
                        </Link>
                        {lesson.published && (
                          <Link href={'/learn/' + lesson.id} className="btn small primary">
                            Mở phòng học Fein <ArrowRight size={14} />
                          </Link>
                        )}
                      </div>
                    </div>

                    {isPreviewing && (
                      <div style={{ maxWidth: 820 }}>
                        {lesson.video.kind === 'whiteboard' && lesson.whiteboard ? (
                          <WhiteboardStage
                            key={lesson.video.src + '-' + lesson.revision}
                            audioSrc={lesson.video.src}
                            script={lesson.whiteboard}
                            stepTimings={lesson.stepTimings}
                            duration={lesson.duration}
                            title={lesson.title}
                          />
                        ) : (
                          <video
                            key={lesson.video.src + '-' + lesson.revision}
                            src={lesson.video.src}
                            controls
                            style={{ width: '100%', borderRadius: 16, display: 'block' }}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
