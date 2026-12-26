'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { TeacherVoiceProfile, TeacherVoicePrompt } from '@/lib/teacher-voice-store';

function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const numFrames = samples.length;
  const buffer = new ArrayBuffer(44 + numFrames * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numFrames * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numFrames * 2, true);
  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export default function TeacherPersonalVoiceStudio({
  initialProfile,
  prompts,
}: {
  initialProfile: TeacherVoiceProfile;
  prompts: TeacherVoicePrompt[];
}) {
  const [profile, setProfile] = useState<TeacherVoiceProfile>(initialProfile);
  const [displayName, setDisplayName] = useState(initialProfile.displayName);
  const [recordingPromptId, setRecordingPromptId] = useState<string | null>(null);
  const [uploadingPromptId, setUploadingPromptId] = useState<string | null>(null);
  const [training, setTraining] = useState(false);
  const [level, setLevel] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef(44100);
  const startedAtRef = useRef(0);
  const activePromptRef = useRef<TeacherVoicePrompt | null>(null);

  const stopHardware = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (ctxRef.current && ctxRef.current.state !== 'closed') {
      void ctxRef.current.close().catch(() => {});
    }
    ctxRef.current = null;
    setLevel(0);
  }, []);

  useEffect(() => () => stopHardware(), [stopHardware]);

  async function startRecording(prompt: TeacherVoicePrompt) {
    if (recordingPromptId || uploadingPromptId) return;
    setError('');
    setNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      sampleRateRef.current = ctx.sampleRate;
      chunksRef.current = [];
      activePromptRef.current = prompt;
      startedAtRef.current = performance.now();

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        chunksRef.current.push(new Float32Array(input));
        let sq = 0;
        for (let i = 0; i < input.length; i++) sq += input[i] * input[i];
        const rms = Math.sqrt(sq / input.length);
        setLevel(Math.min(1, rms * 5.5));
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      setRecordingPromptId(prompt.id);
    } catch {
      setError('Không thể truy cập micro. Hãy cấp quyền Micro trong trình duyệt và thử lại.');
      stopHardware();
    }
  }

  async function stopAndUpload() {
    const prompt = activePromptRef.current;
    if (!prompt || !recordingPromptId) return;
    const durationSec = Math.max(0.5, (performance.now() - startedAtRef.current) / 1000);
    const totalLen = chunksRef.current.reduce((s, a) => s + a.length, 0);
    const merged = new Float32Array(totalLen);
    let pos = 0;
    for (const part of chunksRef.current) {
      merged.set(part, pos);
      pos += part.length;
    }
    const sr = sampleRateRef.current;
    stopHardware();
    setRecordingPromptId(null);
    setUploadingPromptId(prompt.id);

    try {
      const wavBlob = encodeMonoWav(merged, sr);
      const form = new FormData();
      form.append('audio', wavBlob, `${prompt.id}.wav`);
      form.append('promptId', prompt.id);
      form.append('text', prompt.text);
      form.append('displayName', displayName.trim() || 'Giọng Giảng viên');
      form.append('durationSec', String(durationSec));
      const res = await fetch('/api/teacher/my-voice', { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as {
        profile?: TeacherVoiceProfile;
        error?: string;
      };
      if (!res.ok || !data.profile) throw new Error(data.error || 'Chưa lưu được bản thu.');
      setProfile(data.profile);
      setNotice(`Đã lưu bản thu câu ${prompt.id.toUpperCase()} (${durationSec.toFixed(1)}s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chưa lưu được bản thu.');
    } finally {
      setUploadingPromptId(null);
    }
  }

  async function removeClip(promptId: string) {
    setError('');
    try {
      const res = await fetch('/api/teacher/my-voice?promptId=' + encodeURIComponent(promptId), {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { profile?: TeacherVoiceProfile };
      if (res.ok && data.profile) setProfile(data.profile);
    } catch {
      setError('Chưa xoá được bản thu.');
    }
  }

  async function handleTrainAndSave() {
    if (training) return;
    setTraining(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/teacher/my-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'train',
          displayName: displayName.trim() || 'Giọng Giảng viên',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        profile?: TeacherVoiceProfile;
        error?: string;
      };
      if (!res.ok || !data.profile) {
        throw new Error(data.error || 'Chưa thể huấn luyện giọng. Hãy thu tối thiểu 3 câu mẫu.');
      }
      setProfile(data.profile);
      setNotice(
        `Đã huấn luyện & lưu thành công "${data.profile.displayName}"! Bạn có thể chọn giọng này ngay khi tạo khoá học từ PDF.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Huấn luyện giọng thất bại.');
    } finally {
      setTraining(false);
    }
  }

  const clipsByPrompt = new Map(profile.clips.map((c) => [c.promptId, c]));
  const progressPct = Math.min(100, Math.round((profile.clipCount / prompts.length) * 100));
  const stabilityLabel =
    profile.clipCount >= 10
      ? 'Chuẩn Studio Song ngữ (Rất ổn định)'
      : profile.clipCount >= 6
        ? 'Ổn định tốt (Khuyến nghị thu thêm tới 10+ câu)'
        : profile.clipCount >= 3
          ? 'Cơ bản (Đủ để huấn luyện thử)'
          : `Cần thu ít nhất 3 câu (đã thu ${profile.clipCount}/12)`;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <section className="panel sd-reveal" style={{ padding: '22px 24px', display: 'grid', gap: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: '1.22rem', color: '#0b3b66' }}>
                Phòng thu giọng Song ngữ Anh – Việt cá nhân
              </h2>
              <span className={'badge ' + (profile.status === 'ready' ? 'green' : 'amber')}>
                {profile.status === 'ready' ? (
                  <>
                    <CheckCircle2 size={12} /> Giọng đã sẵn sàng
                  </>
                ) : (
                  'Chưa huấn luyện'
                )}
              </span>
            </div>
            <p className="fine" style={{ margin: 0 }}>
              Thu <strong>10–12 câu song ngữ Việt–Anh</strong> (tối thiểu 3 câu) để ghép bộ mẫu chuẩn thanh điệu và
              thuật ngữ chuyên ngành, sau đó bấm <strong>1 nút</strong> để tự huấn luyện &amp; lưu giọng của bạn.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              data-fein-action="train-self-voice"
              className="btn primary"
              disabled={training || profile.clipCount < 3}
              onClick={() => void handleTrainAndSave()}
            >
              {training ? <Loader2 size={15} className="sd-spin" /> : <Sparkles size={15} />}
              {training ? 'Đang huấn luyện & lưu…' : 'Huấn luyện & Lưu giọng của tôi'}
            </button>
            {profile.status === 'ready' && (
              <Link href="/teacher/ai-course" className="btn">
                Dùng cho khoá học <ArrowRight size={14} />
              </Link>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 600 }}>
            <span style={{ color: '#0b3b66' }}>Độ ổn định mẫu giọng: {stabilityLabel}</span>
            <span style={{ color: '#1267d6' }}>
              {profile.clipCount}/{prompts.length} câu ({profile.totalDurationSec}s)
            </span>
          </div>
          <div
            style={{
              height: 8,
              borderRadius: 999,
              background: 'rgba(11, 59, 102, 0.08)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                borderRadius: 999,
                background:
                  profile.clipCount >= 10
                    ? 'linear-gradient(90deg, #16a34a, #0284c7)'
                    : 'linear-gradient(90deg, #1267d6, #38a3f1)',
                transformOrigin: 'left',
                transform: `scaleX(${Math.max(0.02, progressPct / 100)})`,
                transition: 'transform 340ms cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            />
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'flex-end',
            paddingTop: 8,
            borderTop: '1px solid rgba(11, 59, 102, 0.08)',
          }}
        >
          <label className="field" style={{ flex: '1 1 260px', maxWidth: 360, margin: 0 }}>
            Tên hiển thị giọng thuyết minh
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="VD: Giọng Thầy Minh"
              maxLength={60}
            />
          </label>
          {profile.trainedAt && (
            <div className="fine" style={{ paddingBottom: 8 }}>
              Đã lưu lần cuối: <strong>{new Date(profile.trainedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</strong>
            </div>
          )}
        </div>

        {notice && (
          <p className="notice" style={{ margin: 0 }}>
            {notice}
          </p>
        )}
        {error && (
          <p className="error" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
      </section>

      <section style={{ display: 'grid', gap: 10 }}>
        {prompts.map((p, idx) => {
          const clip = clipsByPrompt.get(p.id);
          const isRec = recordingPromptId === p.id;
          const isUp = uploadingPromptId === p.id;

          return (
            <article
              key={p.id}
              className="panel sd-card-interactive sd-stagger-item"
              style={{
                ['--stagger-i' as string]: Math.min(idx, 10),
                padding: '16px 18px',
                display: 'grid',
                gap: 10,
                borderColor: isRec ? '#e11d48' : clip ? 'rgba(22, 163, 74, 0.35)' : undefined,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className={'badge ' + (clip ? 'green' : '')}>
                    Câu {idx + 1}/12
                  </span>
                  <span className="badge" style={{ background: '#e0f2fe', color: '#0b3b66' }}>
                    {p.tag}
                  </span>
                  <span className="fine" style={{ fontSize: '0.8rem' }}>
                    {p.tip}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {isRec ? (
                    <button
                      type="button"
                      className="btn small danger sd-recording-pulse"
                      onClick={() => void stopAndUpload()}
                    >
                      <Square size={13} fill="currentColor" /> Dừng &amp; Lưu
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={clip ? 'btn small' : 'btn small primary'}
                      disabled={Boolean(recordingPromptId || uploadingPromptId)}
                      onClick={() => void startRecording(p)}
                    >
                      {isUp ? <Loader2 size={13} className="sd-spin" /> : <Mic size={13} />}
                      {isUp ? 'Đang lưu…' : clip ? 'Thu lại' : 'Bắt đầu thu'}
                    </button>
                  )}

                  {clip && !isRec && (
                    <>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          const audio = new Audio(clip.audioUrl);
                          void audio.play().catch(() => {});
                        }}
                      >
                        <Play size={13} /> Nghe ({clip.durationSec}s)
                      </button>
                      <button
                        type="button"
                        className="btn small danger"
                        aria-label="Xoá bản thu"
                        onClick={() => void removeClip(p.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </div>
              </div>

              <p
                style={{
                  margin: 0,
                  fontSize: '1.01rem',
                  fontWeight: 500,
                  color: '#0f172a',
                  lineHeight: 1.56,
                }}
              >
                “{p.text}”
              </p>

              {isRec && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Volume2 size={16} color="#e11d48" />
                  <div className="sd-voice-eq" aria-hidden="true">
                    {Array.from({ length: 12 }).map((_, barIdx) => {
                      const wave = Math.sin((barIdx + 1) * 0.85 + level * 12) * 0.35 + 0.65;
                      const scaleY = Math.max(0.18, Math.min(1, level * wave * 1.45));
                      return (
                        <span
                          key={barIdx}
                          style={{
                            transform: `scaleY(${scaleY.toFixed(2)})`,
                          }}
                        />
                      );
                    })}
                  </div>
                  <span style={{ fontSize: '0.78rem', fontWeight: 600, color: '#e11d48' }}>
                    Đang thu âm chuẩn WAV…
                  </span>
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
