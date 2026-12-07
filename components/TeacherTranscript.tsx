'use client';
import { useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Flag, Play, Plus, Subtitles } from 'lucide-react';
import { modeNames, stamp, type Checkpoint, type Segment, type VideoSource, type WhiteboardScript } from '@/lib/types';
import { WhiteboardStage, type WhiteboardPlaybackHandle } from './WhiteboardStage';

type Props = {
  video: VideoSource;
  whiteboard?: WhiteboardScript;
  stepTimings?: { start: number; end: number }[];
  duration: number;
  segments: Segment[];
  checkpoints: Checkpoint[];
  editText: (index: number, text: string) => void;
  addAt: (time: number) => void;
  openCheckpoint: (id: string) => void;
};

export default function TeacherTranscript({
  video,
  whiteboard,
  stepTimings,
  duration,
  segments,
  checkpoints,
  editText,
  addAt,
  openCheckpoint,
}: Props) {
  const media = useRef<HTMLVideoElement>(null);
  const wbRef = useRef<WhiteboardPlaybackHandle>(null);
  const [read, setRead] = useState(false),
    [marked, setMarked] = useState<number | null>(null);
  const [seek, setSeek] = useState({ time: 0, nonce: 0 });

  function preview(time: number) {
    setMarked(time);
    if (video.kind === 'whiteboard' && wbRef.current) {
      wbRef.current.seek(time);
      wbRef.current.play();
    } else if (video.kind === 'mp4' && media.current) {
      media.current.currentTime = time;
      media.current.play().catch(() => {});
    } else {
      setSeek((s) => ({ time: Math.floor(time), nonce: s.nonce + 1 }));
    }
  }

  return (
    <section className="studio-transcript">
      <div className="studio-player" style={video.kind === 'whiteboard' ? { aspectRatio: 'auto', background: 'transparent' } : undefined}>
        {video.kind === 'whiteboard' && whiteboard ? (
          <WhiteboardStage
            ref={wbRef}
            audioSrc={video.src}
            script={whiteboard}
            stepTimings={stepTimings}
            duration={duration}
            title="Bảng trắng tương tác"
          />
        ) : video.kind === 'mp4' ? (
          <video ref={media} controls preload="metadata" src={video.src} aria-label="Video bài giảng" title="Xem trước bài giảng" />
        ) : (
          <iframe
            key={seek.nonce}
            title="Xem trước video YouTube"
            allow="autoplay; fullscreen"
            allowFullScreen
            src={'https://www.youtube-nocookie.com/embed/' + video.src + '?start=' + seek.time + (seek.nonce ? '&autoplay=1' : '')}
          />
        )}
      </div>
      <div className="studio-wave-wrap" aria-label="Điểm dừng trên dòng thời gian">
        <div className="studio-wave">
          {checkpoints
            .filter((cp) => Number.isFinite(cp.at))
            .map((cp, i) => (
              <button
                key={cp.id}
                type="button"
                style={{ left: Math.max(2, Math.min(98, (100 * cp.at) / Math.max(1, duration))) + '%' }}
                className={'studio-marker ' + cp.mode}
                onClick={() => {
                  preview(cp.at);
                  openCheckpoint(cp.id);
                }}
                title={stamp(cp.at) + ' · ' + modeNames[cp.mode]}
                aria-label={'Chỉnh điểm dừng ' + (i + 1) + ' lúc ' + stamp(cp.at)}
              >
                {i + 1}
              </button>
            ))}
        </div>
        <div className="studio-timer">
          <span>00:00</span>
          <span>{stamp(duration)}</span>
        </div>
      </div>
      <button type="button" className="transcript-toggle" onClick={() => setRead(!read)} aria-expanded={read}>
        <span>
          <Subtitles size={20} /> Lời giảng <small>{segments.length} đoạn</small>
        </span>
        <ChevronDown size={16} className={read ? 'opened' : ''} />
      </button>
      {read && (
        <div className="transcript-rows">
          {segments.map((seg, i) => {
            const cp = checkpoints.find((c) => c.at > seg.start && c.at <= seg.end);
            return (
              <div className={'transcript-line ' + (marked === seg.start ? 'selected' : '')} key={i}>
                <div className="transcript-line-head">
                  <button
                    type="button"
                    className="timestamp-btn"
                    onClick={() => preview(seg.start)}
                    aria-label={'Phát từ ' + stamp(seg.start)}
                  >
                    <Play size={12} /> {stamp(seg.start)}–{stamp(seg.end)}
                  </button>
                  {cp ? (
                    <button type="button" onClick={() => openCheckpoint(cp.id)} className="transcript-link">
                      <Flag size={12} /> {modeNames[cp.mode]} <ArrowUpRight size={12} />
                    </button>
                  ) : checkpoints.length < 12 ? (
                    <button type="button" onClick={() => addAt(seg.end)} className="transcript-link">
                      <Plus size={12} /> Đặt mốc ở cuối đoạn
                    </button>
                  ) : null}
                </div>
                <textarea
                  value={seg.text}
                  rows={2}
                  aria-label={'Lời giảng đoạn ' + (i + 1)}
                  onChange={(e) => editText(i, e.target.value)}
                />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
