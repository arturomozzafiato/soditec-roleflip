'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { FeinCoDrawSketch, VideoSource, WhiteboardScript } from '@/lib/types';
import {
  FeinCoDrawBoard,
  WhiteboardStage,
  type WhiteboardPlaybackHandle,
} from '@/components/WhiteboardStage';
import { announcePlayback } from '@/lib/voice-player';

export type Playback = {
  seek: (second: number) => void;
  pause: () => void;
  play: () => void;
  duration: () => number;
  currentTime: () => number;
};

type YouTubePlayer = {
  getCurrentTime(): number;
  getDuration(): number;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(time: number, allowSeekAhead: boolean): void;
  destroy(): void;
};

type YouTubeAPI = {
  Player: new (
    element: HTMLElement,
    config: {
      videoId: string;
      width: string;
      height: string;
      playerVars: Record<string, string | number>;
      events: {
        onReady: (event: { target: YouTubePlayer }) => void;
        onStateChange: (event: { data: number; target: YouTubePlayer }) => void;
        onError: () => void;
      };
    },
  ) => YouTubePlayer;
};

type YouTubeWindow = Window & { YT?: YouTubeAPI; onYouTubeIframeAPIReady?: () => void };
let loadingYouTube: Promise<YouTubeAPI> | undefined;

function youtubeAPI() {
  const host = window as YouTubeWindow;
  if (host.YT?.Player) return Promise.resolve(host.YT);
  if (loadingYouTube) return loadingYouTube;
  loadingYouTube = new Promise<YouTubeAPI>((resolve, reject) => {
    const script = document.createElement('script');
    const previous = host.onYouTubeIframeAPIReady;
    const failure = () => {
      clearTimeout(timer);
      script.remove();
      host.onYouTubeIframeAPIReady = previous;
      loadingYouTube = undefined;
      reject(new Error('Không tải được trình phát YouTube.'));
    };
    const timer = window.setTimeout(failure, 18000);
    host.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer);
      host.onYouTubeIframeAPIReady = previous;
      if (host.YT?.Player) resolve(host.YT);
      else failure();
      previous?.();
    };
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = failure;
    document.head.appendChild(script);
  });
  return loadingYouTube;
}

type PlayerProps = {
  video: VideoSource;
  whiteboard?: WhiteboardScript;
  stepTimings?: { start: number; end: number }[];
  lessonDuration?: number;
  startAt?: number;
  captions: string;
  title: string;
  blocked: boolean;
  controlsLocked: boolean;
  feinSketch?: FeinCoDrawSketch | null;
  onDismissSketch?: () => void;
  onReady: () => void;
  onTime: (second: number) => void;
  onEnd: () => void;
};

export const LessonPlayer = forwardRef<Playback, PlayerProps>(function LessonPlayer(props, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const wbRef = useRef<WhiteboardPlaybackHandle>(null);
  const mount = useRef<HTMLDivElement>(null);
  const youtube = useRef<YouTubePlayer | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useImperativeHandle(
    ref,
    () => ({
      seek(second) {
        if (wbRef.current) {
          wbRef.current.seek(second);
          return;
        }
        if (
          video.current &&
          video.current.readyState >= 1 &&
          Math.abs(video.current.currentTime - second) > 0.08
        ) {
          video.current.currentTime = Math.max(0, Math.min(second, video.current.duration || second));
        }
        youtube.current?.seekTo(second, true);
      },
      pause() {
        wbRef.current?.pause();
        video.current?.pause();
        youtube.current?.pauseVideo();
      },
      play() {
        wbRef.current?.play();
        if (video.current) void video.current.play().catch(() => {});
        youtube.current?.playVideo();
      },
      duration() {
        return wbRef.current?.duration() || video.current?.duration || youtube.current?.getDuration() || 0;
      },
      currentTime() {
        return wbRef.current?.currentTime() ?? video.current?.currentTime ?? youtube.current?.getCurrentTime() ?? 0;
      },
    }),
    [],
  );

  useEffect(() => {
    if (props.blocked) {
      wbRef.current?.pause();
      video.current?.pause();
      youtube.current?.pauseVideo();
    }
  }, [props.blocked]);

  useEffect(() => {
    if (props.video.kind !== 'youtube' || !mount.current) return;
    const target = document.createElement('div');
    mount.current.replaceChildren(target);
    let disposed = false;
    let instance: YouTubePlayer | undefined;
    let clock: number | undefined;
    let readyTimeout: number | undefined;
    const fail = () => {
      window.clearTimeout(readyTimeout);
      if (!disposed)
        setError(
          'YouTube chưa phát được video. Hãy kiểm tra kết nối hoặc nhờ giảng viên kiểm tra quyền nhúng video.',
        );
    };
    void youtubeAPI()
      .then((api) => {
        if (disposed) return;
        readyTimeout = window.setTimeout(fail, 20000);
        instance = new api.Player(target, {
          width: '100%',
          height: '100%',
          videoId: props.video.src,
          playerVars: { playsinline: 1, origin: window.location.origin, rel: 0 },
          events: {
            onReady(event) {
              window.clearTimeout(readyTimeout);
              if (disposed) return;
              youtube.current = event.target;
              latest.current.onReady();
              if (latest.current.blocked) event.target.pauseVideo();
              clock = window.setInterval(() => {
                if (!disposed) latest.current.onTime(event.target.getCurrentTime());
              }, 200);
            },
            onStateChange(event) {
              if (disposed) return;
              // A ready iframe can signal playback before our ready callback has installed
              // its controller. Handle the first seek and pause against this event's target.
              if (!youtube.current) youtube.current = event.target;
              if (event.data === 0) latest.current.onEnd();
              if (event.data === 1) {
                if (latest.current.blocked) event.target.pauseVideo();
                else announcePlayback();
                latest.current.onTime(event.target.getCurrentTime());
              }
            },
            onError: fail,
          },
        });
      })
      .catch(fail);
    return () => {
      disposed = true;
      window.clearTimeout(readyTimeout);
      window.clearInterval(clock);
      youtube.current = null;
      instance?.destroy();
    };
  }, [props.video.kind, props.video.src, attempt]);

  function retry() {
    setError('');
    setAttempt((value) => value + 1);
  }

  if (error)
    return (
      <div className="rf-player-failure" role="alert">
        <p>{error}</p>
        <button type="button" onClick={retry}>
          Tải lại video
        </button>
      </div>
    );
  return (
    <div className="rf-player">
      {props.video.kind === 'whiteboard' && props.whiteboard ? (
        <WhiteboardStage
          ref={wbRef}
          key={attempt}
          audioSrc={props.video.src}
          script={props.whiteboard}
          stepTimings={props.stepTimings}
          duration={props.lessonDuration || 60}
          startAt={props.startAt}
          title={props.title}
          blocked={props.blocked}
          controlsLocked={props.controlsLocked}
          feinSketch={props.feinSketch}
          onDismissSketch={props.onDismissSketch}
          onReady={props.onReady}
          onTime={props.onTime}
          onEnd={props.onEnd}
        />
      ) : (
        <div style={{ width: '100%', height: '100%' }} inert={props.blocked || props.controlsLocked || undefined}>
          {props.video.kind === 'mp4' ? (
            <video
              ref={video}
              key={attempt}
              src={props.video.src}
              controls={!props.blocked && !props.controlsLocked}
              playsInline
              preload="metadata"
              aria-label={props.title}
              onLoadedMetadata={() => props.onReady()}
              onPlay={(event) => {
                if (latest.current.blocked) event.currentTarget.pause();
                else announcePlayback();
              }}
              onTimeUpdate={(event) => props.onTime(event.currentTarget.currentTime)}
              onSeeked={(event) => props.onTime(event.currentTarget.currentTime)}
              onEnded={props.onEnd}
              onError={() =>
                setError('Không mở được tệp video. Hãy thử lại hoặc nhờ giảng viên kiểm tra tệp bài giảng.')
              }
            >
              <track kind="captions" src={props.captions} srcLang="vi" label="Tiếng Việt" />
            </video>
          ) : (
            <div className="rf-youtube" ref={mount} />
          )}
        </div>
      )}
    </div>
  );
});
