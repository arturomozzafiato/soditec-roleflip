'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  Plus,
  Trash2,
  Sparkles,
  Flag,
  Check,
  Save,
  BookOpen,
  Video,
  RefreshCw,
} from 'lucide-react';
import TeacherTranscript from './TeacherTranscript';
import TeacherAudioPreview from './TeacherAudioPreview';
import { api, ApiError, json, message } from './api';
import { useUnsavedWarning } from './useUnsavedWarning';
import { parseBarValue, parsePoint } from '@/lib/plot-expression';
import {
  computeTranscriptSignature,
  modeNames,
  stamp,
  type Lesson,
  type Checkpoint,
  type Mode,
  type Segment,
  type Slide,
  type VideoSource,
  type WhiteboardAction,
  type WhiteboardActionType,
  type WhiteboardContainerKind,
  type WhiteboardCurveKind,
  type WhiteboardLayout,
  type WhiteboardObjectIcon,
  type WhiteboardScript,
} from '@/lib/types';

type Materials = {
  video: VideoSource;
  duration: number | null;
  segments: Segment[];
  slides: Slide[];
  warnings: string[];
};
type Draft = Pick<
  Lesson,
  | 'title'
  | 'description'
  | 'duration'
  | 'video'
  | 'segments'
  | 'slides'
  | 'checkpoints'
  | 'courseId'
  | 'chapterTitle'
  | 'voiceCode'
  | 'generatedScenes'
  | 'whiteboard'
  | 'stepTimings'
  | 'boardEnds'
  | 'transcriptRenderedSignature'
>;
function parseTime(v: string) {
  const t = v.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^\d+:[0-5]\d(\.\d+)?$/.test(t)) {
    const [m, s] = t.split(':');
    return Number(m) * 60 + Number(s);
  }
  return NaN;
}
function timeText(n: number) {
  if (!Number.isFinite(n)) return '';
  return stamp(n) + (n % 1 ? String(Math.round((n % 1) * 1000) / 1000).slice(1) : '');
}
function TimeField({
  label,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  value: number | null;
  onChange: (n: number | null) => void;
  optional?: boolean;
}) {
  const [v, setV] = useState(value === null ? '' : timeText(value)),
    [focused, focus] = useState(false);
  useEffect(() => {
    if (!focused) setV(value === null ? '' : timeText(value));
  }, [value, focused]);
  return (
    <label className="field">
      {label}
      <input
        placeholder="mm:ss"
        value={v}
        aria-invalid={!!v && !Number.isFinite(parseTime(v))}
        onFocus={() => focus(true)}
        onBlur={() => focus(false)}
        onChange={(e) => {
          setV(e.target.value);
          onChange(optional && !e.target.value.trim() ? null : parseTime(e.target.value));
        }}
      />
    </label>
  );
}
function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | undefined;
  onChange: (n: number | undefined) => void;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const read = (raw: string) => (raw.trim() === '' ? undefined : Number(raw));
  useEffect(() => {
    setText((shown) => (read(shown) === value ? shown : value === undefined ? '' : String(value)));
  }, [value]);
  return (
    <label className="studio-number">
      {label}
      <input
        type="number"
        step="any"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = read(e.target.value);
          if (n === undefined || Number.isFinite(n)) onChange(n);
        }}
      />
    </label>
  );
}
/** Points and bars take their numbers from the label when it has any, so only the rest needs typing. */
function PlotNumbers({
  action,
  onChange,
}: {
  action: WhiteboardAction;
  onChange: (values: Partial<WhiteboardAction>) => void;
}) {
  if (action.type === 'plot_point') {
    const written = parsePoint(action.text || '');
    if (written)
      return (
        <small className="fine">
          Toạ độ ({written[0]}; {written[1]}) lấy từ nhãn
        </small>
      );
    const [x, y] = action.coord ?? [];
    return (
      <>
        <NumberField
          label="x"
          value={x}
          onChange={(n) => onChange({ coord: n === undefined && y === undefined ? undefined : [n ?? 0, y ?? 0] })}
        />
        <NumberField
          label="y"
          value={y}
          onChange={(n) => onChange({ coord: n === undefined && x === undefined ? undefined : [x ?? 0, n ?? 0] })}
        />
      </>
    );
  }
  if (action.type === 'plot_bar') {
    const written = parseBarValue(action.text || '');
    if (written !== null) return <small className="fine">Chiều cao {written} lấy từ nhãn</small>;
    return <NumberField label="Giá trị" value={action.value} onChange={(value) => onChange({ value })} />;
  }
  return null;
}
export default function Editor({
  initial,
  copy = false,
  sample,
}: {
  initial?: Lesson;
  copy?: boolean;
  sample: Lesson;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(
    initial ? { ...initial, title: copy ? initial.title + ' (bản sao)' : initial.title } : null,
  );
  const [id, setId] = useState(initial && !copy ? initial.id : ''),
    [revision, setRevision] = useState(initial && !copy ? initial.revision : 1),
    [isPublished, setIsPublished] = useState(Boolean(initial && !copy && initial.published)),
    [whiteboardEdited, setWhiteboardEdited] = useState(false),
    [dirty, setDirty] = useState(false),
    [conflict, setConflict] = useState(false),
    [videoLimitMb, setVideoLimitMb] = useState<number | null>(null);
  const [title, setTitle] = useState(''),
    [description, setDescription] = useState('');
  const [source, setSource] = useState<'youtube' | 'mp4' | 'whiteboard'>('youtube'),
    [youtube, setYoutube] = useState(''),
    [durationEntry, setDurationEntry] = useState(''),
    [wbTopic, setWbTopic] = useState('');
  const [transcript, setTranscript] = useState(''),
    [transcribeEngine, setTranscribeEngine] = useState<
      'auto' | 'gemini-3.5-flash-lite' | 'gemini-3.5-transcribe' | 'chirp'
    >('gemini-3.5-flash-lite'),
    [forceAiTranscript, setForceAiTranscript] = useState(false),
    [videoFile, setVideoFile] = useState<File | null>(null),
    [pdf, setPdf] = useState<File | null>(null);
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [warnings, setWarnings] = useState<string[]>([]),
    [saved, setSaved] = useState('');
  const [proposed, setProposed] = useState<Checkpoint[] | null>(null);
  const alert = useRef<HTMLDivElement>(null);

  const currentTranscriptSig = draft ? computeTranscriptSignature(draft.segments) : '';
  // A new whiteboard lesson plays silence until its voice has been made.
  const awaitingVoice = Boolean(
    !isPublished && draft?.video.kind === 'whiteboard' && /\/seed-\d+s\.mp3$/i.test(draft.video.src),
  );
  const needsVideoRegen = Boolean(
    awaitingVoice ||
      whiteboardEdited ||
      (draft?.transcriptRenderedSignature &&
        currentTranscriptSig !== draft.transcriptRenderedSignature),
  );

  useUnsavedWarning(dirty);
  useEffect(() => {
    if (source !== 'mp4' || videoLimitMb) return;
    api<{ videoLimitMb?: number }>('/api/capabilities').then(
      (r) => setVideoLimitMb(r.videoLimitMb ?? null),
      () => {},
    );
  }, [source, videoLimitMb]);
  function fail(e: unknown) {
    setError(message(e));
    setConflict(e instanceof ApiError && e.status === 409);
  }

  function syncWhiteboardScript(nextScript: WhiteboardScript) {
    if (!draft) return;
    const flatSteps = nextScript.boards.flatMap((b) => b.steps);
    // Drawings are made while the lesson plays. The voice and its timing change only with the words.
    const shape = (script?: WhiteboardScript) =>
      JSON.stringify(script?.boards.map((b) => b.steps.map((st) => st.narration)));
    setDirty(true);
    setSaved('');
    if (shape(nextScript) === shape(draft.whiteboard)) {
      setDraft({ ...draft, whiteboard: nextScript });
      return;
    }
    const stepDur = Math.max(4, (draft.duration || flatSteps.length * 8) / Math.max(1, flatSteps.length));
    const nextTimings = flatSteps.map((_, idx) => ({
      start: Number((idx * stepDur).toFixed(2)),
      end: Number(((idx + 1) * stepDur).toFixed(2)),
    }));
    const nextSegments: Segment[] = flatSteps.map((st, idx) => ({
      start: nextTimings[idx].start,
      end: nextTimings[idx].end,
      text: st.narration || '…',
    }));
    let cursor = 0;
    const nextBoardEnds = nextScript.boards.map((b) => {
      cursor += b.steps.length;
      return nextTimings[Math.max(0, cursor - 1)]?.end ?? draft.duration;
    });
    const nextDuration = nextTimings.at(-1)?.end ?? draft.duration;
    setDraft({
      ...draft,
      duration: nextDuration,
      whiteboard: nextScript,
      segments: nextSegments,
      stepTimings: nextTimings,
      boardEnds: nextBoardEnds,
    });
    setWhiteboardEdited(true);
  }
  function changeAction(board: number, step: number, values: Partial<WhiteboardAction>) {
    if (!draft?.whiteboard) return;
    const next = structuredClone(draft.whiteboard);
    Object.assign(next.boards[board].steps[step].action, values);
    syncWhiteboardScript(next);
  }

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  function edit<K extends keyof Draft>(k: K, v: Draft[K]) {
    setDraft((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
    setSaved('');
  }
  function changeCP(i: number, values: Partial<Checkpoint>) {
    if (draft)
      edit(
        'checkpoints',
        draft.checkpoints.map((c, idx) => (idx === i ? { ...c, ...values } : c)),
      );
  }
  function useSample() {
    setTitle(sample.title);
    setDescription(sample.description);
    setDraft({
      ...sample,
      title: sample.title,
      description: sample.description,
    });
    setError('');
    setWarnings([]);
  }
  async function createWhiteboardDraft() {
    setError('');
    setWarnings([]);
    if (!title.trim()) {
      setError('Vui lòng nhập Tên bài học trước khi tạo bài giảng Bảng trắng.');
      return;
    }
    const lines = (wbTopic.trim() || description.trim() || title.trim())
      .split(/\r?\n+/)
      .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
      .filter(Boolean);
    const items = lines.length >= 2 ? lines.slice(0, 6) : [
      `Khái niệm cốt lõi của ${title.trim()}`,
      'Phân tích điều kiện áp dụng và quy tắc biến đổi từng bước',
      `Ví dụ minh hoạ cụ thể giúp kiểm chứng ${title.trim()}`,
    ];
    const stepSec = 8;
    const stepTimings = items.map((_, idx) => ({ start: idx * stepSec, end: (idx + 1) * stepSec }));
    const duration = items.length * stepSec;
    const fresh: Draft = {
      title: title.trim(),
      description: description.trim() || `Bài giảng bảng trắng tương tác: ${title.trim()}.`,
      duration,
      video: { kind: 'whiteboard', src: `/api/media/seed-${duration}s.mp3` },
      segments: items.map((txt, idx) => ({
        start: idx * stepSec,
        end: (idx + 1) * stepSec,
        text: txt,
      })),
      slides: [
        {
          page: 1,
          at: 0,
          text: `${title.trim()}: ${items.join(' · ')}`,
        },
      ],
      whiteboard: {
        boards: [
          {
            kind: 'theory',
            title: title.trim(),
            layout: 'notes',
            steps: items.map((txt, idx) => ({
              narration: txt,
              action: {
                type: 'write',
                text: txt.slice(0, 72),
                style: idx === 0 ? 'heading' : 'bullet',
              },
            })),
          },
        ],
      },
      stepTimings,
      boardEnds: [duration],
      checkpoints: [],
    };
    setDraft(fresh);
    setDirty(true);
    await suggest(fresh);
  }
  async function ingest() {
    setError('');
    setWarnings([]);
    if (source === 'whiteboard') {
      await createWhiteboardDraft();
      return;
    }
    setBusy('ingest');
    try {
      if (!title.trim()) throw new Error('Hãy đặt tên bài học trước khi đọc học liệu.');
      const data = new FormData();
      if (source === 'mp4') {
        if (!videoFile) throw new Error('Hãy chọn tệp video MP4 từ máy tính.');
        if (videoLimitMb && videoFile.size > videoLimitMb * 1024 * 1024)
          throw new Error(
            `Video này nặng ${Math.ceil(videoFile.size / 1024 / 1024)} MB, tối đa là ${videoLimitMb} MB. Với video dài hơn, hãy dùng liên kết YouTube.`,
          );
        data.set('video', videoFile);
        data.set('transcribeEngine', transcribeEngine);
        if (forceAiTranscript) data.set('forceAiTranscript', '1');
      } else {
        const yt = youtube.trim();
        if (!yt) throw new Error('Hãy dán đường dẫn video YouTube.');
        if (!/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//i.test(yt)) {
          throw new Error('Đường dẫn YouTube chưa hợp lệ (ví dụ: https://www.youtube.com/watch?v=...).');
        }
        data.set('youtube', yt);
      }
      if (pdf) data.set('slides', pdf);
      if (transcript.trim()) data.set('transcript', transcript.trim());
      if (durationEntry) {
        const n = parseTime(durationEntry);
        if (!Number.isFinite(n) || n < 1) throw new Error('Thời lượng cần ở dạng mm:ss hoặc số giây.');
        data.set('duration', String(n));
      }
      const materials = await api<Materials>('/api/ingest', { method: 'POST', body: data });
      const duration =
        materials.duration || Math.ceil(Math.max(...materials.segments.map((s) => s.end)));
      const fresh: Draft = {
        title: title.trim(),
        description: description.trim(),
        video: materials.video,
        segments: materials.segments,
        slides: materials.slides,
        duration,
        checkpoints: [],
      };
      setDraft(fresh);
      setDirty(true);
      setWarnings(materials.warnings);
      await suggest(fresh);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy('');
    }
  }
  async function suggest(d: Draft) {
    setBusy('suggest');
    setError('');
    try {
      const result = await api<{ checkpoints: Checkpoint[] }>(
        '/api/teacher/suggest',
        json('POST', { segments: d.segments, duration: d.duration }),
      );
      if (d.checkpoints.length) setProposed(result.checkpoints);
      else edit('checkpoints', result.checkpoints);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy('');
    }
  }
  async function regenerateVideo() {
    if (!draft) return;
    setBusy('regen');
    setError('');
    setConflict(false);
    setSaved('');
    try {
      let targetId = id;
      let targetRevision = revision;
      if (!targetId) {
        const created = await api<{ lesson: Lesson }>(
          '/api/teacher/lessons',
          json('POST', { ...draft, published: false, revision }),
        );
        targetId = created.lesson.id;
        targetRevision = created.lesson.revision;
        setId(targetId);
        setRevision(targetRevision);
        window.history.replaceState(null, '', '/teacher/edit/' + targetId);
      }
      const { lesson } = await api<{ lesson: Lesson }>(
        `/api/teacher/lessons/${targetId}/regenerate-video`,
        json('POST', {
          title: draft.title,
          description: draft.description,
          segments: draft.segments,
          whiteboard: draft.whiteboard,
          checkpoints: draft.checkpoints,
          voiceCode: draft.voiceCode,
          revision: targetRevision,
        }),
      );
      setId(lesson.id);
      setRevision(lesson.revision);
      setIsPublished(lesson.published);
      setWhiteboardEdited(false);
      setDraft(lesson);
      setDirty(false);
      setSaved('Đã cập nhật toàn bộ video, hình vẽ bảng trắng và giọng đọc!');
      window.dispatchEvent(new CustomEvent('rf-auth-change'));
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }
  async function save(published: boolean) {
    if (!draft) return;
    if (published && needsVideoRegen) {
      setError(
        'Bạn đã thay đổi lời giảng (transcript). Hãy bấm "Tạo lại toàn bộ video" trước khi xuất bản.',
      );
      return;
    }
    setBusy(published ? 'publish' : 'save');
    setError('');
    setConflict(false);
    setSaved('');
    try {
      if (!draft.title.trim() || !Number.isFinite(draft.duration) || draft.duration < 1)
        throw new Error('Điền tên và thời lượng hợp lệ cho bài học.');
      if (
        draft.slides.some((s) => s.at !== null && !Number.isFinite(s.at)) ||
        draft.checkpoints.some((c) => !Number.isFinite(c.at) || !Number.isFinite(c.reviewStart))
      )
        throw new Error('Mốc thời gian cần ở dạng mm:ss hoặc số giây.');
      const { lesson } = await api<{ lesson: Lesson }>(
        id ? '/api/teacher/lessons/' + id : '/api/teacher/lessons',
        json(id ? 'PUT' : 'POST', {
          ...draft,
          published,
          revision,
          allowPublishedEdit: true,
        }),
      );
      setId(lesson.id);
      setRevision(lesson.revision);
      setIsPublished(lesson.published);
      setDraft(lesson);
      setDirty(false);
      if (published && !isPublished) {
        router.push(draft.courseId ? '/teacher/ai-course' : '/teacher');
        router.refresh();
        return;
      }
      setSaved(lesson.published ? 'Đã lưu thay đổi trực tiếp cho bài học đã xuất bản.' : 'Đã lưu bản nháp.');
      window.history.replaceState(null, '', '/teacher/edit/' + lesson.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  }
  /** The way out of a conflict that loses nothing: this version becomes a lesson of its own. */
  async function saveAsNew() {
    if (!draft) return;
    setBusy('save');
    try {
      const { lesson } = await api<{ lesson: Lesson }>(
        '/api/teacher/lessons',
        json('POST', { ...draft, title: (draft.title + ' (bản của tôi)').slice(0, 150), published: false }),
      );
      setId(lesson.id);
      setRevision(lesson.revision);
      setIsPublished(false);
      setDraft(lesson);
      setDirty(false);
      setConflict(false);
      setError('');
      setSaved(`Đã lưu thành bản nháp mới «${lesson.title}».`);
      window.history.replaceState(null, '', '/teacher/edit/' + lesson.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy('');
    }
  }
  function openCheckpoint(checkpointId: string) {
    requestAnimationFrame(() => {
      const field = document.getElementById('checkpoint-' + checkpointId);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }
  function addCP(target?: number) {
    if (!draft || draft.checkpoints.length >= 12) return;
    const ends = draft.segments
      .map((s) => s.end)
      .filter((n) => !draft.checkpoints.some((c) => c.at === n));
    let fallbackAt = target ?? ends.at(-1) ?? draft.duration;
    while (draft.checkpoints.some((c) => c.at === fallbackAt) && fallbackAt > 1) {
      fallbackAt = Number((fallbackAt - 0.5).toFixed(2));
    }
    const mode = (['teach', 'trap', 'apply'] as const)[draft.checkpoints.length % 3];
    const nextId = crypto.randomUUID();
    edit('checkpoints', [
      ...draft.checkpoints,
      {
        id: nextId,
        title: 'Điểm dừng mới',
        at: fallbackAt,
        reviewStart: Math.max(0, Number((fallbackAt - 20).toFixed(2))),
        mode,
        prompt: '',
        note: '',
        ...(mode === 'apply' ? { choices: ['', '', '', ''], correctIndex: 0, explanation: '' } : {}),
      },
    ]);
    if (target !== undefined) openCheckpoint(nextId);
  }
  return (
    <main className="shell studio-page studio-editor">
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <Link className="crumb" href="/teacher">
          <ChevronLeft size={16} />
          Phòng giảng viên
        </Link>
        {draft?.courseId && (
          <Link className="crumb" href="/teacher/ai-course">
            <ChevronLeft size={16} />
            Khoá học AI từ đề cương
          </Link>
        )}
      </div>
      <div className="page-intro">
        <div>
          <h1>{!id ? 'Soạn bài học' : isPublished ? 'Chỉnh sửa bài đã xuất bản' : 'Chỉnh sửa bản nháp'}</h1>
          <p>
            {draft
              ? 'Thay đổi chỉ được giữ lại khi bạn bấm lưu. Nếu sửa lời giảng, hãy tạo lại video để giọng đọc khớp với lời mới.'
              : 'Chọn video để tạo các điểm dừng dựa trên lời giảng.'}
          </p>
        </div>
      </div>
      <div ref={alert} aria-live="polite" className="section-block status-region">
        {error && <p className="error">{error}</p>}
        {conflict && (
          <div className="actions" style={{ marginTop: 10 }}>
            <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void saveAsNew()}>
              Lưu bản của tôi thành bài mới
            </button>
            <button type="button" className="btn small" disabled={!!busy} onClick={() => window.location.reload()}>
              Mở bản mới nhất
            </button>
          </div>
        )}
        {saved && <p className="notice">{saved}</p>}
        {warnings.map((w) => (
          <p key={w} className="notice">
            {w}
          </p>
        ))}
      </div>
      {!draft ? (
        <div className="two-col section-block studio-ingest-grid">
          <form
            className="panel fields"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void ingest();
            }}
          >
            <h2>Video và học liệu</h2>
            <label className="field">
              Tên bài học
              <input
                value={title}
                maxLength={150}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ví dụ: Trung bình và trung vị"
                required
              />
            </label>
            <label className="field">
              Mô tả ngắn
              <textarea
                value={description}
                rows={2}
                maxLength={800}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <div className="tabs" aria-label="Nguồn video">
              <button
                type="button"
                className="tab"
                aria-pressed={source === 'youtube'}
                onClick={() => setSource('youtube')}
              >
                YouTube
              </button>
              <button
                type="button"
                className="tab"
                aria-pressed={source === 'mp4'}
                onClick={() => setSource('mp4')}
              >
                Tải MP4
              </button>
              <button
                type="button"
                className="tab"
                aria-pressed={source === 'whiteboard'}
                onClick={() => setSource('whiteboard')}
              >
                Bảng trắng
              </button>
            </div>
            {source === 'youtube' ? (
              <label className="field">
                Đường dẫn YouTube
                <input
                  type="url"
                  value={youtube}
                  onChange={(e) => setYoutube(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=…"
                  required
                />
              </label>
            ) : source === 'mp4' ? (
              <>
                <div className="field">
                  <label htmlFor="rf-editor-mp4-input">Video MP4</label>
                  <label
                    htmlFor="rf-editor-mp4-input"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '9px 12px',
                      border: '1px dashed rgba(18,103,214,0.35)',
                      borderRadius: 10,
                      background: '#f8fafc',
                      cursor: 'pointer',
                      position: 'relative',
                    }}
                  >
                    <span style={{ fontSize: '0.84rem', color: videoFile ? '#0c2340' : '#64748b' }}>
                      {videoFile
                        ? `Đã chọn: ${videoFile.name}`
                        : 'Chưa chọn tệp MP4 nào' + (videoLimitMb ? ` (tối đa ${videoLimitMb} MB)` : '')}
                    </span>
                    <span className="btn small">{videoFile ? 'Đổi tệp' : 'Chọn tệp MP4'}</span>
                    <input
                      id="rf-editor-mp4-input"
                      type="file"
                      accept="video/mp4,.mp4"
                      onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                    />
                  </label>
                </div>
                <label className="field">
                  Mô hình AI phiên âm bài giảng
                  <select
                    value={transcribeEngine}
                    onChange={(e) =>
                      setTranscribeEngine(
                        e.target.value as
                          | 'auto'
                          | 'gemini-3.5-flash-lite'
                          | 'gemini-3.5-transcribe'
                          | 'chirp',
                      )
                    }
                  >
                    <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite (Nhanh + Tư duy)</option>
                    <option value="gemini-3.5-transcribe">Gemini 3.5 Transcribe (Chuyên dụng)</option>
                    <option value="chirp">Google Cloud Chirp (Nhận diện giọng nói)</option>
                  </select>
                </label>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: '0.84rem',
                    color: '#334155',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={forceAiTranscript}
                    onChange={(e) => setForceAiTranscript(e.target.checked)}
                    style={{ width: 'auto' }}
                  />
                  Phiên âm mới hoàn toàn bằng AI từ âm thanh video
                </label>
              </>
            ) : (
              <div className="field">
                <label htmlFor="rf-wb-topic-notes">Các ý chính cần viết lên Bảng trắng (mỗi dòng 1 ý)</label>
                <textarea
                  id="rf-wb-topic-notes"
                  rows={4}
                  value={wbTopic}
                  onChange={(e) => setWbTopic(e.target.value)}
                  placeholder={
                    'Ví dụ:\n- Bản chất tìm kiếm nhị phân chia đôi mảng đã sắp xếp\n- Điều kiện dừng khi left > right hoặc tìm thấy phần tử\n- Độ phức tạp thời gian O(log n)'
                  }
                />
                <small>
                  Để tạo trọn bộ khoá học từ đề cương PDF, hãy dùng{' '}
                  <Link href="/teacher/ai-course" style={{ color: '#1267d6', fontWeight: 600 }}>
                    Tạo từ PDF
                  </Link>
                  .
                </small>
              </div>
            )}
            {source !== 'whiteboard' && (
              <>
                <div className="field">
                  <label htmlFor="rf-editor-pdf-input">Slide PDF (tùy chọn)</label>
                  <label
                    htmlFor="rf-editor-pdf-input"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 12px',
                      border: '1px solid rgba(0,0,0,0.14)',
                      borderRadius: 10,
                      background: '#ffffff',
                      cursor: 'pointer',
                      position: 'relative',
                    }}
                  >
                    <span style={{ fontSize: '0.84rem', color: pdf ? '#0c2340' : '#64748b' }}>
                      {pdf ? `Đã chọn: ${pdf.name}` : 'Chưa chọn tệp PDF đính kèm'}
                    </span>
                    <span className="btn small">{pdf ? 'Đổi tệp' : 'Chọn tệp PDF'}</span>
                    <input
                      id="rf-editor-pdf-input"
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={(e) => setPdf(e.target.files?.[0] || null)}
                      style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                    />
                  </label>
                </div>
                <label className="field">
                  Thời lượng nếu đã biết
                  <input
                    className="mini"
                    value={durationEntry}
                    onChange={(e) => setDurationEntry(e.target.value)}
                    placeholder="mm:ss"
                  />
                </label>
                <label className="field">
                  Lời giảng có mốc thời gian (tùy chọn)
                  <textarea
                    rows={4}
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                    placeholder={'[00:00 - 00:15] Nội dung đoạn đầu…\n[00:15 - 00:30] Ý tiếp theo…'}
                  />
                  <small>
                    Có thể dán phụ đề VTT, SRT hoặc từng đoạn có thời gian. Để trống để tự lấy phụ đề hoặc
                    nhận diện lời nói.
                  </small>
                </label>
              </>
            )}
            <button className="btn primary" disabled={!!busy}>
              <Sparkles size={16} />
              {busy
                ? 'Đang xử lý học liệu…'
                : source === 'whiteboard'
                  ? 'Tạo bảng trắng & gợi ý điểm dừng'
                  : 'Đọc học liệu và gợi ý điểm dừng'}
            </button>
          </form>
          <aside className="workspace-note studio-sample-note">
            <span className="stat-icon marigold">
              <BookOpen size={23} />
            </span>
            <h2>Thử với bài mẫu</h2>
            <div className="sample-illustration" aria-hidden="true">
              <span>2</span>
              <span>4</span>
              <span>6</span>
              <span>8</span>
              <span>10</span>
            </div>
            <p className="fine">
              Mở video thống kê dài 80 giây cùng lời giảng và ba điểm dừng để chỉnh sửa ngay.
            </p>
            <button className="btn padded" disabled={!!busy} onClick={useSample}>
              Dùng bài mẫu
            </button>
          </aside>
        </div>
      ) : (
        <div className="two-col section-block studio-edit-grid">
          <div className="fields">
            <section className="panel fields">
              <div className="split">
                <h2>Thông tin bài học &amp; Lời giảng</h2>
                {(draft.whiteboard || draft.generatedScenes) && !needsVideoRegen && (
                  <span className="badge green">Video đã đồng bộ lời giảng</span>
                )}
              </div>

              {needsVideoRegen && (
                <div
                  className="notice fields"
                  style={{
                    background: 'rgba(255, 159, 10, 0.12)',
                    color: '#92400e',
                    border: '1px solid rgba(255, 159, 10, 0.3)',
                  }}
                >
                  <strong>{awaitingVoice ? 'Bài chưa có giọng đọc' : 'Lời giảng đã được chỉnh sửa'}</strong>
                  <p style={{ fontSize: '0.84rem' }}>
                    {awaitingVoice
                      ? 'Hãy tạo video để Fein đọc lời giảng trước khi xuất bản.'
                      : 'Hãy tạo lại video để giọng đọc và bảng trắng khớp với lời mới trước khi xuất bản.'}
                  </p>
                  <div>
                    <button
                      type="button"
                      className="btn primary small"
                      disabled={!!busy}
                      onClick={() => void regenerateVideo()}
                    >
                      <RefreshCw size={14} />
                      {busy === 'regen'
                        ? 'Đang tạo lại toàn bộ video…'
                        : 'Tạo lại toàn bộ video'}
                    </button>
                  </div>
                </div>
              )}

              <label className="field">
                Tên bài học
                <input
                  value={draft.title}
                  onChange={(e) => edit('title', e.target.value)}
                  maxLength={150}
                />
              </label>
              <label className="field">
                Mô tả ngắn
                <textarea
                  rows={2}
                  value={draft.description}
                  onChange={(e) => edit('description', e.target.value)}
                  maxLength={800}
                />
              </label>
              <TimeField
                label="Thời lượng video"
                value={draft.duration}
                onChange={(n) => edit('duration', n ?? NaN)}
              />
              <TeacherTranscript
                key={draft.video.src + '-' + revision}
                video={draft.video}
                whiteboard={draft.whiteboard}
                stepTimings={draft.stepTimings}
                duration={draft.duration}
                segments={draft.segments}
                checkpoints={draft.checkpoints}
                editText={(index, text) => {
                  if (draft.whiteboard?.boards?.length) {
                    const nextWb = structuredClone(draft.whiteboard);
                    let flatIdx = 0;
                    for (const b of nextWb.boards) {
                      for (const st of b.steps) {
                        if (flatIdx === index) st.narration = text;
                        flatIdx++;
                      }
                    }
                    syncWhiteboardScript(nextWb);
                  } else {
                    edit(
                      'segments',
                      draft.segments.map((seg, i) => (i === index ? { ...seg, text } : seg)),
                    );
                  }
                }}
                addAt={addCP}
                openCheckpoint={openCheckpoint}
              />

              {draft.whiteboard?.boards && draft.whiteboard.boards.length > 0 && (
                <details className="reading" style={{ marginTop: 8 }}>
                  <summary style={{ fontWeight: 600, cursor: 'pointer' }}>
                    Biên tập Kịch bản &amp; Hình vẽ Bảng trắng ({draft.whiteboard.boards.length} bảng — Đồ thị, Giỏ đồ/Tập hợp, Sơ đồ)
                  </summary>
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, marginTop: 12 }}>
                    {draft.whiteboard.boards.map((board, bIdx) => (
                      <div
                        key={bIdx}
                        style={{
                          border: '1px solid rgba(11, 59, 102, 0.16)',
                          borderRadius: 12,
                          padding: 12,
                          background: '#f8fafc',
                          display: 'grid',
                          gridTemplateColumns: 'minmax(0, 1fr)',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          <strong style={{ fontSize: '0.85rem', color: '#0b3b66' }}>Bảng {bIdx + 1}</strong>
                          <input
                            value={board.title}
                            aria-label={`Tiêu đề bảng ${bIdx + 1}`}
                            onChange={(e) => {
                              const next = structuredClone(draft.whiteboard!);
                              next.boards[bIdx].title = e.target.value;
                              syncWhiteboardScript(next);
                            }}
                            style={{ flex: '1 1 200px', fontWeight: 600 }}
                          />
                          <select
                            aria-label={`Bố cục bảng ${bIdx + 1}`}
                            value={board.layout}
                            onChange={(e) => {
                              const next = structuredClone(draft.whiteboard!);
                              next.boards[bIdx].layout = e.target.value as WhiteboardLayout;
                              syncWhiteboardScript(next);
                            }}
                            style={{ width: 'auto' }}
                          >
                            <option value="notes">Ghi chú &amp; công thức</option>
                            <option value="illustration">Minh hoạ (Giỏ đồ / Xe đẩy / Tập hợp)</option>
                            <option value="graph">Đồ thị trục toạ độ Oxy</option>
                            <option value="diagram_graph">Đồ thị đỉnh – cạnh / Cây</option>
                            <option value="flow">Sơ đồ luồng bước</option>
                            <option value="compare">So sánh 2 cột</option>
                            <option value="code">Khung mã lệnh</option>
                          </select>
                          {draft.whiteboard!.boards.length > 1 && (
                            <button
                              type="button"
                              className="btn small danger"
                              aria-label={`Xoá bảng ${bIdx + 1}`}
                              onClick={() => {
                                if (!window.confirm(`Xoá bảng ${bIdx + 1} «${board.title}» cùng các bước vẽ?`)) return;
                                const next = structuredClone(draft.whiteboard!);
                                next.boards.splice(bIdx, 1);
                                syncWhiteboardScript(next);
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>

                        {board.steps.map((st, sIdx) => (
                          <div
                            key={sIdx}
                            style={{
                              background: '#ffffff',
                              border: '1px solid #e2e8f0',
                              borderRadius: 10,
                              padding: 10,
                              display: 'grid',
                              gridTemplateColumns: 'minmax(0, 1fr)',
                              gap: 6,
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                              <span style={{ fontSize: '0.76rem', fontWeight: 600, color: '#475569' }}>
                                Bước {sIdx + 1}
                              </span>
                              <select
                                aria-label={`Hành động vẽ bảng ${bIdx + 1} bước ${sIdx + 1}`}
                                value={st.action.type}
                                onChange={(e) => {
                                  const next = structuredClone(draft.whiteboard!);
                                  next.boards[bIdx].steps[sIdx].action.type =
                                    e.target.value as WhiteboardActionType;
                                  syncWhiteboardScript(next);
                                }}
                                style={{ width: 'auto', fontSize: '0.8rem', padding: '4px 8px' }}
                              >
                                <option value="write">Viết chữ / công thức</option>
                                <option value="draw_container">Vẽ giỏ đồ / xe đẩy / tập hợp</option>
                                <option value="draw_item">Vẽ vật thể (táo, cam, chuối, sách...)</option>
                                <option value="plot_axes">Vẽ hệ trục Oxy</option>
                                <option value="plot_curve">Vẽ đường cong hàm số</option>
                                <option value="plot_point">Vẽ điểm / vectơ</option>
                                <option value="plot_bar">Vẽ cột biểu đồ</option>
                                <option value="graph_vertex">Vẽ đỉnh đồ thị</option>
                                <option value="graph_edge">Nối cạnh đồ thị</option>
                                <option value="node">Vẽ ô sơ đồ luồng</option>
                                <option value="left">Viết cột trái</option>
                                <option value="right">Viết cột phải</option>
                                <option value="code">Viết mã nguồn</option>
                                <option value="circle">Khoanh tròn đỏ</option>
                                <option value="underline">Gạch chân</option>
                                <option value="highlight">Tô bút dạ vàng</option>
                                <option value="note">Ghi chú lề</option>
                                <option value="none">Chỉ nói, không vẽ</option>
                              </select>

                              {st.action.type === 'draw_container' && (
                                <select
                                  value={st.action.containerKind || 'basket'}
                                  onChange={(e) => {
                                    const next = structuredClone(draft.whiteboard!);
                                    next.boards[bIdx].steps[sIdx].action.containerKind =
                                      e.target.value as WhiteboardContainerKind;
                                    syncWhiteboardScript(next);
                                  }}
                                  style={{ width: 'auto', fontSize: '0.8rem', padding: '4px 8px' }}
                                >
                                  <option value="cart">Xe đẩy (Cart)</option>
                                  <option value="basket">Giỏ đồ / Giỏ hoa quả</option>
                                  <option value="venn">Biểu đồ Venn 2 tập</option>
                                  <option value="set_oval">Tập hợp A</option>
                                  <option value="box">Hộp / Ngăn nhớ</option>
                                </select>
                              )}

                              {st.action.type === 'draw_item' && (
                                <select
                                  value={st.action.icon || 'apple'}
                                  onChange={(e) => {
                                    const next = structuredClone(draft.whiteboard!);
                                    next.boards[bIdx].steps[sIdx].action.icon =
                                      e.target.value as WhiteboardObjectIcon;
                                    syncWhiteboardScript(next);
                                  }}
                                  style={{ width: 'auto', fontSize: '0.8rem', padding: '4px 8px' }}
                                >
                                  <option value="apple">🍎 Quả táo</option>
                                  <option value="orange">🍊 Quả cam</option>
                                  <option value="banana">🍌 Quả chuối</option>
                                  <option value="grape">🍇 Chùm nho</option>
                                  <option value="strawberry">🍓 Quả dâu</option>
                                  <option value="watermelon">🍉 Dưa hấu</option>
                                  <option value="book">📘 Cuốn sách</option>
                                  <option value="cube">🧊 Khối hộp</option>
                                  <option value="coin">🪙 Đồng xu</option>
                                  <option value="star">⭐ Ngôi sao</option>
                                  <option value="ball">⚽ Quả bóng</option>
                                  <option value="person">🧑 Sinh viên</option>
                                  <option value="laptop">💻 Máy tính</option>
                                  <option value="flask">🧪 Bình thí nghiệm</option>
                                  <option value="card">🃏 Thẻ bài</option>
                                  <option value="gem">💎 Viên đá quý</option>
                                </select>
                              )}

                              {st.action.type === 'plot_curve' && (
                                <select
                                  value={st.action.curve || 'linear'}
                                  onChange={(e) => {
                                    const next = structuredClone(draft.whiteboard!);
                                    next.boards[bIdx].steps[sIdx].action.curve =
                                      e.target.value as WhiteboardCurveKind;
                                    syncWhiteboardScript(next);
                                  }}
                                  style={{ width: 'auto', fontSize: '0.8rem', padding: '4px 8px' }}
                                >
                                  <option value="linear">Đường thẳng (ax + b)</option>
                                  <option value="quadratic">Parabol (x²)</option>
                                  <option value="cubic">Bậc ba (x³)</option>
                                  <option value="sine">Hàm sin(x)</option>
                                  <option value="cosine">Hàm cos(x)</option>
                                  <option value="exp">Hàm mũ (eˣ)</option>
                                  <option value="log">Hàm log(x)</option>
                                  <option value="sqrt">Căn bậc hai (√x)</option>
                                  <option value="hyperbola">Hyperbol (1/x)</option>
                                  <option value="bell">Phân phối chuẩn</option>
                                </select>
                              )}

                              <PlotNumbers
                                action={st.action}
                                onChange={(values) => changeAction(bIdx, sIdx, values)}
                              />

                              <input
                                value={st.action.text || ''}
                                aria-label={`Nội dung trên bảng ${bIdx + 1} bước ${sIdx + 1}`}
                                placeholder="Nội dung viết / nhãn hình vẽ trên bảng…"
                                onChange={(e) => {
                                  const next = structuredClone(draft.whiteboard!);
                                  next.boards[bIdx].steps[sIdx].action.text = e.target.value;
                                  syncWhiteboardScript(next);
                                }}
                                style={{ flex: '1 1 200px', fontSize: '0.82rem', padding: '4px 8px' }}
                              />
                              {board.steps.length > 1 && (
                                <button
                                  type="button"
                                  className="btn small danger"
                                  aria-label={`Xoá bước ${sIdx + 1}`}
                                  onClick={() => {
                                    const next = structuredClone(draft.whiteboard!);
                                    next.boards[bIdx].steps.splice(sIdx, 1);
                                    syncWhiteboardScript(next);
                                  }}
                                >
                                  ✕
                                </button>
                              )}
                            </div>

                            <textarea
                              rows={2}
                              aria-label={`Lời giảng bảng ${bIdx + 1} bước ${sIdx + 1}`}
                              value={st.narration}
                              onChange={(e) => {
                                const next = structuredClone(draft.whiteboard!);
                                next.boards[bIdx].steps[sIdx].narration = e.target.value;
                                syncWhiteboardScript(next);
                              }}
                              style={{ fontSize: '0.85rem' }}
                            />
                          </div>
                        ))}

                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              const next = structuredClone(draft.whiteboard!);
                              next.boards[bIdx].steps.push({
                                narration: 'Giải thích bổ sung cho ý tiếp theo.',
                                action: {
                                  type: board.layout === 'illustration' ? 'draw_item' : 'write',
                                  text: 'Ý mới',
                                  style: 'bullet',
                                },
                              });
                              syncWhiteboardScript(next);
                            }}
                          >
                            <Plus size={13} /> Thêm bước vẽ
                          </button>
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      className="btn small"
                      style={{ width: 'fit-content' }}
                      onClick={() => {
                        const next = structuredClone(draft.whiteboard!);
                        next.boards.push({
                          kind: 'example',
                          title: `Bảng ${next.boards.length + 1}: Minh hoạ mới`,
                          layout: 'illustration',
                          steps: [
                            {
                              narration: 'Hãy quan sát giỏ đồ minh hoạ trực quan trên bảng.',
                              action: { type: 'draw_container', containerKind: 'cart', text: 'Giỏ hàng A' },
                            },
                            {
                              narration: 'Phần tử đầu tiên nằm trong giỏ là quả táo.',
                              action: { type: 'draw_item', icon: 'apple', text: 'Táo ∈ A' },
                            },
                          ],
                        });
                        syncWhiteboardScript(next);
                      }}
                    >
                      <Plus size={14} /> Thêm bảng trắng mới
                    </button>
                  </div>
                </details>
              )}
              {draft.slides.length > 0 && (
                <details className="reading" open={!draft.whiteboard && !draft.generatedScenes}>
                  <summary>Gắn thời điểm cho {draft.slides.length} trang slide</summary>
                  <p className="hint">
                    Fein chỉ dùng trang có thời điểm đã được giảng. Để trống nếu chưa rõ.
                  </p>
                  {draft.slides.map((s, i) => (
                    <div className="student-detail" key={s.page}>
                      <p className="fine">{s.text.slice(0, 280)}</p>
                      <TimeField
                        label={'Trang ' + s.page + ' được giảng lúc'}
                        value={s.at}
                        optional
                        onChange={(n) =>
                          edit(
                            'slides',
                            draft.slides.map((p, j) => (j === i ? { ...p, at: n } : p)),
                          )
                        }
                      />
                    </div>
                  ))}
                </details>
              )}
            </section>
            <section className="panel fields">
              <div className="split">
                <h2>Điểm dừng của Fein</h2>
                <span className="badge">{draft.checkpoints.length} điểm dừng</span>
              </div>
              <p className="fine">
                Đổi mốc dừng, thêm hoặc xoá điểm dừng thì không cần tạo lại video, chỉ cần bấm lưu.
              </p>
              {draft.checkpoints.map((c, i) => (
                <fieldset
                  className={'editor-cp studio-cp ' + c.mode}
                  key={c.id}
                  id={'checkpoint-' + c.id}
                  tabIndex={-1}
                >
                  <legend>
                    <Flag size={13} /> Điểm dừng {i + 1} <span>· {modeNames[c.mode]}</span>
                  </legend>
                  <div className="field-pair">
                    <label className="field">
                      Chủ đề
                      <input
                        value={c.title}
                        onChange={(e) => changeCP(i, { title: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      Hoạt động
                      <select
                        value={c.mode}
                        onChange={(e) => {
                          const mode = e.target.value as Mode;
                          changeCP(i, {
                            mode,
                            ...(mode === 'apply' && !c.choices
                              ? { choices: ['', '', '', ''], correctIndex: 0 }
                              : {}),
                          });
                        }}
                      >
                        {Object.entries(modeNames).map(([value, name]) => (
                          <option key={value} value={value}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="field-pair">
                    <TimeField
                      label="Dừng video lúc"
                      value={c.at}
                      onChange={(n) => changeCP(i, { at: n ?? NaN })}
                    />
                    <TimeField
                      label="Ôn lại từ"
                      value={c.reviewStart}
                      onChange={(n) => changeCP(i, { reviewStart: n ?? NaN })}
                    />
                  </div>
                  <label className="field">
                    Câu hỏi của Fein
                    <textarea
                      rows={2}
                      value={c.prompt}
                      onChange={(e) => changeCP(i, { prompt: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    Tiêu chí chấm riêng cho giảng viên
                    <input value={c.note} onChange={(e) => changeCP(i, { note: e.target.value })} />
                  </label>
                  {c.mode === 'trap' && (
                    <div className="fields studio-answer-key">
                      <label className="field">
                        Tên lỗi của mệnh đề
                        <input
                          value={c.fallacy || ''}
                          onChange={(e) => changeCP(i, { fallacy: e.target.value })}
                          placeholder="Ví dụ: Lấy số giữa trước khi sắp xếp"
                        />
                      </label>
                      <label className="field">
                        Cách sửa để Fein giải thích
                        <textarea
                          rows={2}
                          value={c.explanation || ''}
                          onChange={(e) => changeCP(i, { explanation: e.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  {c.mode === 'apply' && (
                    <div className="fields studio-answer-key">
                      <div>
                        <h3>Phương án trắc nghiệm</h3>
                        <p className="fine">
                          Chọn dấu tròn ở đáp án đúng. Sinh viên xem lời giải sau khi nộp.
                        </p>
                      </div>
                      {(c.choices || ['', '', '', '']).map((choice, index, all) => (
                        <div className="studio-choice" key={index}>
                          <label title="Đáp án đúng">
                            <input
                              type="radio"
                              name={'answer-' + c.id}
                              aria-label={'Đáp án đúng ' + String.fromCharCode(65 + index)}
                              checked={c.correctIndex === index}
                              onChange={() => changeCP(i, { correctIndex: index })}
                            />
                            <b>{String.fromCharCode(65 + index)}</b>
                          </label>
                          <input
                            aria-label={'Phương án ' + String.fromCharCode(65 + index)}
                            value={choice}
                            onChange={(e) =>
                              changeCP(i, {
                                choices: all.map((old, k) => (k === index ? e.target.value : old)),
                              })
                            }
                          />
                        </div>
                      ))}
                      <label className="field">
                        Lời giải sau khi nộp
                        <textarea
                          rows={2}
                          value={c.explanation || ''}
                          onChange={(e) => changeCP(i, { explanation: e.target.value })}
                        />
                      </label>
                    </div>
                  )}
                  <div className="studio-cp-actions">
                    <TeacherAudioPreview text={c.prompt} />
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() =>
                        edit(
                          'checkpoints',
                          draft.checkpoints.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <Trash2 size={14} />
                      Xóa điểm dừng
                    </button>
                  </div>
                </fieldset>
              ))}
              <div className="actions">
                <button
                  type="button"
                  className="btn"
                  disabled={draft.checkpoints.length >= 12 || !!busy}
                  onClick={() => addCP()}
                >
                  <Plus size={16} />
                  Thêm điểm dừng
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!!busy}
                  onClick={() => void suggest(draft)}
                >
                  <Sparkles size={16} />
                  {busy === 'suggest' ? 'Đang gợi ý…' : 'Gợi ý từ lời giảng'}
                </button>
              </div>
              {proposed && (
                <div className="notice fields">
                  <b>Điểm dừng được đề xuất</b>
                  {proposed.map((c) => (
                    <p key={c.id} className="fine">
                      {stamp(c.at)} · {c.title} · {c.prompt}
                    </p>
                  ))}
                  <div className="actions">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => {
                        edit('checkpoints', proposed);
                        setProposed(null);
                      }}
                    >
                      Dùng các gợi ý này
                    </button>
                    <button type="button" className="btn small" onClick={() => setProposed(null)}>
                      Giữ điểm dừng hiện tại
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
          <aside className="panel fields studio-publish">
            <span className="stat-icon moss">
              <Flag size={21} />
            </span>
            <h2>Sẵn sàng cho lớp</h2>
            <p
              className="meta-row"
              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, color: '#475569', fontSize: '0.88rem' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Video size={16} />
                {timeText(draft.duration)}
              </span>
              <span aria-hidden="true">·</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Flag size={16} />
                {draft.checkpoints.length} điểm dừng
              </span>
            </p>
            <p className="fine">
              {needsVideoRegen
                ? 'Hãy bấm "Tạo lại toàn bộ video" để đồng bộ giọng đọc theo lời giảng mới trước khi xuất bản.'
                : isPublished
                  ? 'Học viên thấy thay đổi ngay sau khi bạn lưu.'
                  : 'Sau khi xuất bản, học viên có thể vào học ngay.'}
            </p>
            {dirty && (
              <p className="fine" role="status">
                <span className="badge amber">Có thay đổi chưa lưu</span>
              </p>
            )}
            <div className="studio-publish-index">
              {draft.checkpoints.map((cp, i) => (
                <button type="button" key={cp.id} onClick={() => openCheckpoint(cp.id)}>
                  <span className={'studio-index-dot ' + cp.mode}>{i + 1}</span>
                  <span>{modeNames[cp.mode]}</span>
                  <time>{stamp(cp.at)}</time>
                </button>
              ))}
            </div>
            {needsVideoRegen && (
              <button
                type="button"
                className="btn primary full"
                disabled={!!busy}
                onClick={() => void regenerateVideo()}
              >
                <RefreshCw size={16} />
                {busy === 'regen' ? 'Đang tạo lại video…' : 'Tạo lại toàn bộ video'}
              </button>
            )}
            <button
              type="button"
              className={'btn full ' + (!needsVideoRegen ? 'primary' : '')}
              disabled={!!busy || needsVideoRegen}
              onClick={() => void save(true)}
            >
              <Check size={17} />
              {busy === 'publish'
                ? 'Đang lưu…'
                : isPublished
                  ? 'Lưu cập nhật bài đã xuất bản'
                  : 'Xuất bản bài học'}
            </button>
            <button
              type="button"
              className="btn full"
              disabled={!!busy}
              onClick={() => {
                if (
                  isPublished &&
                  !window.confirm('Chuyển về bản nháp? Học viên sẽ không mở được bài này cho tới khi bạn xuất bản lại.')
                )
                  return;
                void save(false);
              }}
            >
              <Save size={16} />
              {busy === 'save' ? 'Đang lưu…' : isPublished ? 'Chuyển về bản nháp' : 'Lưu bản nháp'}
            </button>
          </aside>
        </div>
      )}
    </main>
  );
}
