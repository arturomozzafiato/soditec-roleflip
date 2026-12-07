'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Play, RefreshCw, Sparkles, Volume2 } from 'lucide-react';

interface TrainingStatusDTO {
  state?: string;
  version?: string;
  cleanClips?: number;
  cleanMinutes?: number;
  epochs?: number;
  cumulativeEpochs?: number;
  latestSavedUpdate?: number;
  estimatedTotalUpdates?: number;
  samples?: Record<string, string>;
  updatedAt?: string;
}

const SAMPLE_LABELS: Record<string, string> = {
  'sample_vi_lecture.mp3': 'Tiếng Việt giảng bài',
  'sample_bilingual_stem.mp3': 'Song ngữ Việt – Anh',
  'sample_en_academic.mp3': 'Tiếng Anh học thuật',
  'sample_fein_socratic.mp3': 'Đối thoại Fein',
  'sample_special_math.mp3': 'Số & ký hiệu toán',
};

export default function TrainedVoiceAuditionPanel() {
  const [status, setStatus] = useState<TrainingStatusDTO | null>(null);
  const [customTtsReady, setCustomTtsReady] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [testText, setTestText] = useState(
    'Chào các bạn, hôm nay chúng ta xét phương trình ax + b = 0 trong học phần MI1144E với hơn 1000 sinh viên.',
  );
  const [synthesizing, setSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string>('');

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/teacher/voice-studio/test-model', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          customTtsConfigured?: boolean;
          trainingStatus?: TrainingStatusDTO | null;
        };
        setCustomTtsReady(Boolean(data.customTtsConfigured));
        if (data.trainingStatus) setStatus(data.trainingStatus);
      }
    } catch {
      // ignore transient error
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  function playUrl(url: string) {
    audioRef.current?.pause();
    const player = new Audio(url);
    audioRef.current = player;
    void player.play().catch(() => {});
  }

  async function synthesizeCustomSentence(e: React.FormEvent) {
    e.preventDefault();
    if (!testText.trim() || synthesizing) return;
    setSynthesizing(true);
    setSynthError('');
    try {
      const res = await fetch('/api/teacher/voice-studio/test-model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: testText.trim(), speed: 1.0 }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Không thể tổng hợp giọng nói.');
      }
      const blob = await res.blob();
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      const url = URL.createObjectURL(blob);
      blobUrlRef.current = url;
      playUrl(url);
    } catch (err) {
      setSynthError(err instanceof Error ? err.message : 'Lỗi kết nối dịch vụ giọng nói.');
    } finally {
      setSynthesizing(false);
    }
  }

  if (!status && !customTtsReady) return null;

  const isCompleted = status?.state === 'completed';
  const pct =
    isCompleted
      ? 100
      : status?.estimatedTotalUpdates && status?.latestSavedUpdate
        ? Math.min(99, Math.round((status.latestSavedUpdate / status.estimatedTotalUpdates) * 100))
        : 10;

  return (
    <section
      className="panel"
      style={{
        padding: 20,
        marginBottom: 20,
        display: 'grid',
        gap: 14,
        border: '1px solid rgba(11, 59, 102, 0.14)',
        background: '#ffffff',
      }}
    >
      <div className="split" style={{ alignItems: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span
            className="badge"
            style={{ background: isCompleted ? '#059669' : '#0b3b66', color: '#ffffff' }}
          >
            {isCompleted ? (
              <>
                <CheckCircle2 size={13} style={{ marginRight: 4 }} /> Giọng AI cá nhân đang hoạt động
              </>
            ) : (
              <>
                <Sparkles size={13} style={{ marginRight: 4 }} /> Đang huấn luyện mô hình giọng…
              </>
            )}
          </span>
          {status?.cleanClips && (
            <span className="badge">
              {status.cleanClips} bản thu · {status.cleanMinutes} phút
            </span>
          )}
        </div>

        <button type="button" className="btn small" disabled={loadingStatus} onClick={() => void refreshStatus()}>
          <RefreshCw size={14} /> Làm mới
        </button>
      </div>

      {!isCompleted && (
        <div className="sd-progress-bar" title={`${pct}%`}>
          <i style={{ width: `${Math.max(6, pct)}%` }} />
        </div>
      )}

      {status?.samples && Object.keys(status.samples).length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 8,
          }}
        >
          {Object.entries(status.samples).map(([fname, url]) => (
            <button
              key={fname}
              type="button"
              className="btn small"
              style={{
                justifyContent: 'flex-start',
                background: '#f8fafc',
                whiteSpace: 'normal',
                textAlign: 'left',
                height: 'auto',
              }}
              onClick={() => playUrl(`${url}?v=${encodeURIComponent(status.updatedAt || '1')}`)}
            >
              <Play size={14} /> {SAMPLE_LABELS[fname] || fname}
            </button>
          ))}
        </div>
      )}

      {isCompleted && customTtsReady && (
        <form
          onSubmit={(e) => void synthesizeCustomSentence(e)}
          style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'end' }}
        >
          <label className="field" style={{ margin: 0 }}>
            Nghe thử câu bất kỳ
            <input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder="Nhập nội dung cần đọc thử…"
            />
          </label>
          <button type="submit" className="btn primary" disabled={synthesizing || testText.trim().length < 2}>
            {synthesizing ? <Loader2 size={15} /> : <Volume2 size={15} />}
            {synthesizing ? 'Đang tạo…' : 'Nghe thử'}
          </button>
        </form>
      )}

      {synthError && (
        <p className="error" style={{ margin: 0 }}>
          {synthError}
        </p>
      )}
    </section>
  );
}
