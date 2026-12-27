'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Compass, PlayCircle, X } from 'lucide-react';
import { stamp, type PrerequisiteBridge, type StudentLesson } from '@/lib/types';
import { WhiteboardStage } from '@/components/WhiteboardStage';
import { announcePlayback } from '@/lib/voice-player';

export function PrerequisiteBridgeCard({
  bridge,
  currentLessonId,
  currentLessonTitle,
  currentAt,
  sessionId,
}: {
  bridge: PrerequisiteBridge;
  currentLessonId: string;
  currentLessonTitle: string;
  currentAt: number;
  sessionId?: string;
}) {
  const [inlineOpen, setInlineOpen] = useState(false);
  const [inlineLesson, setInlineLesson] = useState<StudentLesson | null>(null);
  const [loading, setLoading] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inlineOpen && previewRef.current) {
      previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [inlineOpen, loading]);

  async function toggleInlinePreview() {
    if (inlineOpen) {
      setInlineOpen(false);
      return;
    }
    // The YouTube excerpt starts by itself and does not report it.
    announcePlayback();
    setInlineOpen(true);
    if (!inlineLesson) {
      setLoading(true);
      try {
        const res = await fetch('/api/lessons/' + encodeURIComponent(bridge.lessonId), {
          cache: 'no-store',
        });
        if (res.ok) {
          const data = (await res.json()) as { lesson: StudentLesson };
          setInlineLesson(data.lesson);
        }
      } catch {
        // Fallback to snippet card
      } finally {
        setLoading(false);
      }
    }
  }

  const jumpUrl =
    `/learn/${encodeURIComponent(bridge.lessonId)}` +
    `?bridgeFrom=${encodeURIComponent(currentLessonId)}` +
    `&bridgeAt=${Math.floor(currentAt)}` +
    (sessionId ? `&bridgeSession=${encodeURIComponent(sessionId)}` : '') +
    `&bridgeStart=${Math.floor(bridge.startAt)}` +
    `&bridgeEnd=${Math.ceil(bridge.endAt)}` +
    `&bridgeTitle=${encodeURIComponent(currentLessonTitle)}`;

  const clipSeconds = Math.max(7, Math.round(bridge.endAt - bridge.startAt));

  return (
    <div
      className="rf-prereq-bridge"
      aria-label="Thẻ vá lỗ hổng kiến thức nền"
      style={{
        marginTop: 10,
        padding: '11px 12px',
        borderRadius: 14,
        background: 'linear-gradient(180deg, #f0f7ff 0%, #ffffff 100%)',
        border: '1.5px solid rgba(18, 103, 214, 0.28)',
        display: 'grid',
        gap: 8,
        minWidth: 0,
        maxWidth: '100%',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: '0.73rem',
            fontWeight: 700,
            color: '#0b3b66',
            background: '#dbeafe',
            padding: '3px 9px',
            borderRadius: 999,
            maxWidth: '100%',
          }}
        >
          <Compass size={13} /> Kiến thức nền · {bridge.concept}
        </span>
        <span style={{ fontSize: '0.73rem', fontWeight: 600, color: '#1267d6', whiteSpace: 'nowrap' }}>
          {stamp(bridge.startAt)} – {stamp(bridge.endAt)} ({clipSeconds}s)
        </span>
      </div>

      <div style={{ fontSize: '0.83rem', fontWeight: 600, color: '#0c2340' }}>
        {bridge.courseTitle ? `${bridge.courseTitle} · ` : ''}
        {bridge.lessonTitle}
      </div>

      <p style={{ fontSize: '0.79rem', color: '#334155', lineHeight: 1.46, margin: 0 }}>
        {bridge.reason}
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginTop: 2 }}>
        <button
          type="button"
          onClick={() => void toggleInlinePreview()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '6px 10px',
            borderRadius: 999,
            border: '1px solid rgba(18, 103, 214, 0.3)',
            background: '#ffffff',
            color: '#0b3b66',
            fontSize: '0.75rem',
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          {inlineOpen ? <X size={13} /> : <PlayCircle size={14} />}
          {inlineOpen ? 'Đóng xem nhanh' : `Vá nhanh tại chỗ (${clipSeconds}s)`}
        </button>

        <Link
          href={jumpUrl}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '6px 11px',
            borderRadius: 999,
            background: '#1267d6',
            color: '#ffffff',
            fontSize: '0.75rem',
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          Nhảy tới {stamp(bridge.startAt)} &amp; Tự quay lại <ArrowUpRight size={13} />
        </Link>
      </div>

      {inlineOpen && (
        <div ref={previewRef} style={{ marginTop: 4, minWidth: 0, width: '100%', overflow: 'hidden', display: 'grid', gap: 6 }}>
          {loading ? (
            <p style={{ fontSize: '0.78rem', color: '#52637a' }}>Đang tải trích đoạn bài nền tảng…</p>
          ) : inlineLesson?.video.kind === 'whiteboard' && inlineLesson.whiteboard ? (
            <WhiteboardStage
              audioSrc={inlineLesson.video.src}
              script={inlineLesson.whiteboard}
              stepTimings={inlineLesson.stepTimings}
              duration={inlineLesson.duration}
              title={inlineLesson.title}
              compact
              autoPlay
              startAt={bridge.startAt}
              stopAt={bridge.endAt}
            />
          ) : inlineLesson?.video.kind === 'mp4' ? (
            <video
              controls
              autoPlay
              preload="metadata"
              src={inlineLesson.video.src}
              style={{ width: '100%', borderRadius: 12, display: 'block' }}
              onLoadedMetadata={(e) => {
                e.currentTarget.currentTime = bridge.startAt;
              }}
              onPlay={announcePlayback}
              onTimeUpdate={(e) => {
                if (e.currentTarget.currentTime >= bridge.endAt && !e.currentTarget.paused) {
                  e.currentTarget.pause();
                }
              }}
            />
          ) : inlineLesson?.video.kind === 'youtube' ? (
            <iframe
              allowFullScreen
              allow="autoplay"
              title={inlineLesson.title}
              style={{ width: '100%', aspectRatio: '16 / 9', border: 0, borderRadius: 12 }}
              src={`https://www.youtube-nocookie.com/embed/${inlineLesson.video.src}?start=${Math.floor(bridge.startAt)}&end=${Math.ceil(bridge.endAt)}&autoplay=1`}
            />
          ) : null}

          <blockquote
            style={{
              margin: 0,
              padding: '8px 10px',
              borderRadius: 10,
              background: '#f8fafc',
              borderLeft: '3px solid #1267d6',
              fontSize: '0.77rem',
              color: '#1e293b',
              lineHeight: 1.45,
            }}
          >
            <strong>Tóm tắt cốt lõi ({stamp(bridge.startAt)}–{stamp(bridge.endAt)}):</strong> «{bridge.snippet}»
          </blockquote>
        </div>
      )}
    </div>
  );
}
