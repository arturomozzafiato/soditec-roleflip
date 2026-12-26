'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Maximize2, Pause, Play, Subtitles, Volume2, VolumeX } from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass/glass-button-group';
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover';
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider';
import { MathText } from '@/components/MathText';
import { ensureSeekableMp3 } from '@/lib/mp3-xing';
import type { BBox, DrawOp } from '@/lib/whiteboard-drawings';
import {
  stamp,
  type FeinCoDrawSketch,
  type WhiteboardScript,
} from '@/lib/types';
import {
  BOARD,
  COLORS,
  H,
  HAND,
  MONO,
  UI,
  W,
  clamp,
  easeOutCubic,
  ellipsePts,
  hashSeed,
  partialPts,
  pathD,
} from './whiteboard/whiteboard-geometry';
import {
  compileWhiteboardTimeline,
  formatBoardPillTitle,
} from './whiteboard/whiteboard-timeline';
import { FeinCoDrawBoard } from './whiteboard/FeinCoDrawBoard';

export { FeinCoDrawBoard };

export interface WhiteboardPlaybackHandle {
  seek: (second: number) => void;
  pause: () => void;
  play: () => void;
  duration: () => number;
  currentTime: () => number;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export interface WhiteboardStageProps {
  audioSrc: string;
  script: WhiteboardScript;
  stepTimings?: { start: number; end: number }[];
  duration: number;
  title: string;
  blocked?: boolean;
  controlsLocked?: boolean;
  autoPlay?: boolean;
  startAt?: number;
  stopAt?: number;
  compact?: boolean;
  feinSketch?: FeinCoDrawSketch | null;
  onDismissSketch?: () => void;
  onReady?: () => void;
  onTime?: (second: number) => void;
  onEnd?: () => void;
}

export const WhiteboardStage = forwardRef<WhiteboardPlaybackHandle, WhiteboardStageProps>(
  function WhiteboardStage(props, ref) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const bgmAudioRef = useRef<HTMLAudioElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const latest = useRef(props);
    latest.current = props;

    const [playing, setPlaying] = useState(false);
    const [now, setNow] = useState(props.startAt || 0);
    const [audioDur, setAudioDur] = useState(props.duration || 0);
    const [repairedAudioUrl, setRepairedAudioUrl] = useState<string | null>(null);
    const repairAttemptedSrcRef = useRef<string | null>(null);
    const pendingRestoreRef = useRef<{ time: number; shouldPlay: boolean } | null>(null);
    const [speedIdx, setSpeedIdx] = useState(1);
    const [showCaptions, setShowCaptions] = useState(true);
    const [isFullscreen, setIsFullscreen] = useState(false);

    const readVolumePref = (key: string, fallback: number) => {
      if (typeof window === 'undefined') return fallback;
      try {
        const stored = window.localStorage.getItem(key);
        if (stored === null || stored.trim() === '') return fallback;
        const raw = Number(stored);
        if (Number.isFinite(raw)) {
          return Math.max(0, Math.min(100, Math.round(raw)));
        }
      } catch {
        // ignore storage errors
      }
      return fallback;
    };

    const [masterVolume, setMasterVolume] = useState<number>(() =>
      readVolumePref('rf-pdf-vol-v3-master', 100),
    );
    const [videoVolume, setVideoVolume] = useState<number>(() =>
      readVolumePref('rf-pdf-vol-v3-video', 100),
    );
    const [bgmVolume, setBgmVolume] = useState<number>(() =>
      readVolumePref('rf-pdf-vol-v3-bgm', 100),
    );
    const [coDrawMode, setCoDrawMode] = useState<'board' | 'subboard'>('board');
    const [annotProg, setAnnotProg] = useState(0);
    const fxCanvasRef = useRef<HTMLCanvasElement>(null);
    const trailRef = useRef<{ x: number; y: number; alpha: number }[]>([]);
    const useWallClockRef = useRef(false);
    const nowRef = useRef(props.startAt || 0);
    nowRef.current = now;

    // Animate Fein's live red-marker circle / highlight right onto the lecturer's board when feinSketch arrives!
    useEffect(() => {
      if (!props.feinSketch) {
        setAnnotProg(0);
        return;
      }
      setCoDrawMode('board');
      setAnnotProg(0);
      let raf = 0;
      const t0 = performance.now();
      const step = (ts: number) => {
        const p = clamp((ts - t0) / 1100, 0, 1);
        setAnnotProg(easeOutCubic(p));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    }, [props.feinSketch]);

    const compiled = useMemo(
      () => compileWhiteboardTimeline(props.script, props.stepTimings, props.duration || 60),
      [props.script, props.stepTimings, props.duration],
    );

    // Stitched MP3s have frame-derived timings. The browser can estimate a different
    // duration from the first bitrate until it has read the entire stream.
    const timedDuration = props.stepTimings?.length === compiled.steps.length && props.duration > 0 &&
      Math.abs((props.stepTimings.at(-1)?.end ?? 0) - props.duration) < 0.5 ? props.duration : 0;
    const effectiveDuration = timedDuration || Math.max(audioDur, compiled.totalDuration, 1);

    const effectiveAudioSrc = repairedAudioUrl || props.audioSrc || undefined;

    useEffect(() => {
      setRepairedAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      repairAttemptedSrcRef.current = null;
      pendingRestoreRef.current = null;
    }, [props.audioSrc]);

    useEffect(() => {
      return () => {
        if (repairedAudioUrl) URL.revokeObjectURL(repairedAudioUrl);
      };
    }, [repairedAudioUrl]);

    const seekInternal = useCallback((second: number) => {
      const clamped = clamp(second, 0, effectiveDuration);
      if (audioRef.current && !useWallClockRef.current) {
        try {
          // Skip redundant micro-seeks within 0.35s so the MP3 decoder never needlessly re-seeks!
          if (
            Math.abs(audioRef.current.currentTime - clamped) > 0.35 &&
            (!Number.isFinite(audioRef.current.duration) || clamped <= audioRef.current.duration)
          ) {
            audioRef.current.currentTime = clamped;
          }
        } catch {
          // Audio metadata still loading
        }
      }
      nowRef.current = clamped;
      setNow(clamped);
      latest.current.onTime?.(clamped);
    }, [effectiveDuration]);

    useImperativeHandle(
      ref,
      () => ({
        seek(second: number) {
          seekInternal(second);
        },
        pause() {
          useWallClockRef.current = false;
          audioRef.current?.pause();
          setPlaying(false);
        },
        play() {
          if (latest.current.blocked) return;
          if (nowRef.current >= compiled.totalDuration - 0.15) {
            seekInternal(0);
          }
          const el = audioRef.current;
          if (el && props.audioSrc && !useWallClockRef.current) {
            void el.play().catch(() => {
              useWallClockRef.current = true;
              setPlaying(true);
            });
          } else {
            useWallClockRef.current = true;
            setPlaying(true);
          }
        },
        duration() {
          return effectiveDuration;
        },
        currentTime() {
          return useWallClockRef.current ? nowRef.current : (audioRef.current?.currentTime ?? nowRef.current);
        },
      }),
      [compiled.totalDuration, effectiveDuration, props.audioSrc, seekInternal],
    );

    useEffect(() => {
      if (props.blocked) {
        audioRef.current?.pause();
        setPlaying(false);
      }
    }, [props.blocked]);

    // Smooth 60fps animation loop synced to HTMLAudioElement with seamless wall-clock fallback
    useEffect(() => {
      if (!playing) return;
      let raf = 0;
      let lastFrameTs = performance.now();
      const tick = (ts: number) => {
        const dt = Math.min(0.1, Math.max(0, (ts - lastFrameTs) / 1000));
        lastFrameTs = ts;
        const el = audioRef.current;

        let t = nowRef.current;
        if (el && !useWallClockRef.current && !el.paused && !el.ended) {
          t = el.currentTime;
        } else {
          t = Math.min(compiled.totalDuration, nowRef.current + dt * SPEEDS[speedIdx]);
        }

        nowRef.current = t;
        setNow(t);
        latest.current.onTime?.(t);

        if (latest.current.stopAt !== undefined && t >= latest.current.stopAt) {
          el?.pause();
          setPlaying(false);
          return;
        }
        if (useWallClockRef.current && t >= compiled.totalDuration - 0.02) {
          useWallClockRef.current = false;
          setPlaying(false);
          latest.current.onEnd?.();
          return;
        }
        raf = window.requestAnimationFrame(tick);
      };
      raf = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(raf);
    }, [compiled.totalDuration, playing, speedIdx]);

    useEffect(() => {
      const el = audioRef.current;
      if (!el) return;
      el.playbackRate = SPEEDS[speedIdx];
    }, [speedIdx]);

    useEffect(() => {
      try {
        window.localStorage.setItem('rf-pdf-vol-v3-master', String(masterVolume));
        window.localStorage.setItem('rf-pdf-vol-v3-video', String(videoVolume));
        window.localStorage.setItem('rf-pdf-vol-v3-bgm', String(bgmVolume));
      } catch {
        // ignore storage errors
      }
      const lectureEl = audioRef.current;
      if (lectureEl) {
        const effectiveVideo = clamp((masterVolume / 100) * (videoVolume / 100), 0, 1);
        lectureEl.volume = effectiveVideo;
        lectureEl.muted = effectiveVideo <= 0;
      }
      const bgm = bgmAudioRef.current;
      if (!bgm) return;
      // Background music at 100% slider caps at 1.5% actual audio volume (0.015) so voice always stays crisp
      const effectiveBgm = clamp((masterVolume / 100) * (bgmVolume / 100) * 0.015, 0, 0.015);
      bgm.volume = effectiveBgm;
      bgm.muted = effectiveBgm <= 0;
      if (playing && !props.blocked && !props.controlsLocked && effectiveBgm > 0) {
        void bgm.play().catch(() => {});
      } else {
        bgm.pause();
      }
    }, [masterVolume, videoVolume, bgmVolume, playing, props.blocked, props.controlsLocked]);

    useEffect(() => {
      const onFsChange = () => {
        setIsFullscreen(Boolean(stageRef.current && document.fullscreenElement === stageRef.current));
      };
      document.addEventListener('fullscreenchange', onFsChange);
      return () => document.removeEventListener('fullscreenchange', onFsChange);
    }, []);

    // Locate current active step & page at timestamp `now`
    // When paused at an exact board-end checkpoint (e.g. 00:28), stay on the completed board instead of wiping to blank next board!
    const activeStepIdx = useMemo(() => {
      const steps = compiled.steps;
      if (!steps.length) return 0;
      for (let i = 0; i < steps.length; i++) {
        const tolerance = !playing && (props.controlsLocked || props.blocked) ? 0.08 : 0;
        if (now < steps[i].end + tolerance) return i;
      }
      return steps.length - 1;
    }, [compiled.steps, now, playing, props.blocked, props.controlsLocked]);

    const activeStep = compiled.steps[activeStepIdx];
    const activePage = compiled.pages[activeStep?.boardPageIndex ?? 0];

    // Calculate wipe progress & active drawing op progress at 60fps
    const renderState = useMemo(() => {
      if (!activeStep || !activePage) return null;
      const stepElapsed = Math.max(0, now - activeStep.start);
      const stepTotal = Math.max(0.2, activeStep.end - activeStep.start);

      const hasWipe = activeStep.wipeFromPageIndex !== null && playing;
      const wipeDur = hasWipe ? Math.min(0.52, stepTotal * 0.25) : 0;
      if (hasWipe && stepElapsed < wipeDur) {
        const prevPage = compiled.pages[activeStep.wipeFromPageIndex!];
        const prevOps = prevPage ? prevPage.steps.flatMap((s) => s.ops.map((op) => ({ op, p: 1 }))) : [];
        return {
          page: prevPage || activePage,
          nextKind: activePage.kind,
          drawnOps: prevOps,
          wipeProgress: easeOutCubic(stepElapsed / wipeDur),
          penHead: null as { x: number; y: number; mode: 'pen' | 'caret' | 'pointer'; size?: number } | null,
          caption: activeStep.narration,
        };
      }

      const completedOps: { op: DrawOp; p: number }[] = [];
      for (const st of activePage.steps) {
        if (st.globalIndex < activeStep.globalIndex) {
          for (const op of st.ops) completedOps.push({ op, p: 1 });
        }
      }

      const isPausedAtStepStart = !playing && stepElapsed < 0.06;
      const drawElapsed = Math.max(0, stepElapsed - wipeDur);
      const totalWeight = activeStep.ops.reduce((s, o) => s + o.weight, 0);
      const drawBudget = totalWeight > 0 ? clamp(totalWeight / 22, 0.55, Math.min(4.2, Math.max(0.55, stepTotal - wipeDur - 0.25))) : 0;
      const drawProgress = isPausedAtStepStart
        ? 1
        : drawBudget > 0
          ? easeOutCubic(drawElapsed / drawBudget)
          : 1;
      const weightCursor = drawProgress * totalWeight;

      let accW = 0;
      let penHead: { x: number; y: number; mode: 'pen' | 'caret' | 'pointer'; size?: number } | null = null;

      for (const op of activeStep.ops) {
        const localP = clamp((weightCursor - accW) / Math.max(0.01, op.weight), 0, 1);
        accW += op.weight;
        if (localP <= 0) continue;
        completedOps.push({ op, p: localP });

        if (localP < 1) {
          if (op.kind === 'text') {
            const totalChars = op.lines.reduce((s, l) => s + l.length, 0) || 1;
            let rem = localP * totalChars;
            for (let li = 0; li < op.lines.length; li++) {
              const lineLen = op.lines[li].length || 1;
              const lp = clamp(rem / lineLen, 0, 1);
              rem -= lineLen;
              if (lp > 0 && lp < 1) {
                const left = op.anchor === 'middle' ? op.x - op.widths[li] / 2 : op.x;
                const hx = left + op.widths[li] * lp;
                const hy = op.y + li * op.lh;
                penHead =
                  op.font === 'mono'
                    ? { x: hx, y: hy - op.size * 0.85, mode: 'caret', size: op.size }
                    : { x: hx, y: hy - op.size * 0.18, mode: 'pen' };
                break;
              }
            }
          } else if (op.kind === 'stroke') {
            const pts = partialPts(op.pts, localP);
            const tip = pts[pts.length - 1];
            if (tip) penHead = { x: tip[0], y: tip[1], mode: 'pen' };
          } else if (op.kind === 'fill' && op.grow) {
            penHead = { x: op.x + op.w * localP, y: op.y + op.h * 0.55, mode: 'pen' };
          }
        }
      }

      // Hide pen/cursor completely once the board finishes writing so nothing covers text or details!
      return {
        page: activePage,
        nextKind: activePage.kind,
        drawnOps: completedOps,
        wipeProgress: 0,
        penHead,
        caption: activeStep.narration,
      };
    }, [activePage, activeStep, compiled.pages, now, playing]);

    function togglePlay() {
      if (props.blocked || props.controlsLocked) return;
      if (playing) {
        useWallClockRef.current = false;
        audioRef.current?.pause();
        setPlaying(false);
        return;
      }
      if (nowRef.current >= compiled.totalDuration - 0.15) {
        seekInternal(0);
        if (bgmAudioRef.current) bgmAudioRef.current.currentTime = 0;
      }
      const el = audioRef.current;
      if (el && props.audioSrc && !useWallClockRef.current) {
        void el.play().catch(() => {
          useWallClockRef.current = true;
          setPlaying(true);
        });
      } else {
        useWallClockRef.current = true;
        setPlaying(true);
      }
    }

    function jumpTo(second: number) {
      if (props.blocked || props.controlsLocked) return;
      useWallClockRef.current = false;
      seekInternal(second);
      const el = audioRef.current;
      if (el && props.audioSrc) {
        void el.play().catch(() => {
          useWallClockRef.current = true;
          setPlaying(true);
        });
      } else {
        useWallClockRef.current = true;
        setPlaying(true);
      }
    }

    const boardFill =
      renderState?.page.kind === 'example'
        ? '#fffdf5'
        : renderState?.page.kind === 'summary'
          ? '#f8fdf9'
          : '#ffffff';

    // Render 60fps ink-nib trail & glow on HTML5 Canvas overlay
    useEffect(() => {
      const cvs = fxCanvasRef.current;
      if (!cvs) return;
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (isFullscreen) {
        const sx = W / BOARD.w;
        const sy = H / BOARD.h;
        ctx.setTransform(sx, 0, 0, sy, -BOARD.x * sx, -BOARD.y * sy);
      }
      const ph = renderState?.penHead;
      if (ph && ph.mode === 'pen' && renderState?.wipeProgress === 0) {
        trailRef.current.push({ x: ph.x, y: ph.y, alpha: 0.45 });
        if (trailRef.current.length > 10) trailRef.current.shift();
      } else {
        // Clear any leftover trail dots immediately once writing stops so board details stay 100% unobstructed
        trailRef.current = [];
        return;
      }
      for (let i = 0; i < trailRef.current.length; i++) {
        const pt = trailRef.current[i];
        pt.alpha *= 0.86;
        if (pt.alpha < 0.03) continue;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.5 + (i / trailRef.current.length) * 3.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(18, 103, 214, ${pt.alpha.toFixed(3)})`;
        ctx.fill();
      }
    }, [renderState, isFullscreen]);

    // Distinct boards for quick interactive navigation strip
    const uniqueBoardTabs = useMemo(() => {
      const seen = new Set<number>();
      return compiled.pages.filter((p) => {
        if (seen.has(p.boardIndex)) return false;
        seen.add(p.boardIndex);
        return true;
      });
    }, [compiled.pages]);

    return (
      <div
        ref={stageRef}
        className="rf-wb-stage"
        style={{
          position: 'relative',
          width: '100%',
          background: isFullscreen ? boardFill : '#ececea',
          borderRadius: isFullscreen ? 0 : 16,
          overflow: 'hidden',
          userSelect: 'none',
          ...(isFullscreen
            ? {
                display: 'flex',
                flexDirection: 'column',
                height: '100vh',
              }
            : undefined),
        }}
      >
        <audio
          ref={audioRef}
          src={effectiveAudioSrc}
          preload="metadata"
          autoPlay={props.autoPlay}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            const d = el.duration;
            if (Number.isFinite(d) && d > 0) setAudioDur(d);

            // Restore playback seamlessly after upgrading a headerless VBR MP3 with an exact Xing seek TOC!
            if (pendingRestoreRef.current) {
              const { time, shouldPlay } = pendingRestoreRef.current;
              pendingRestoreRef.current = null;
              el.playbackRate = SPEEDS[speedIdx];
              const effectiveVideo = clamp((masterVolume / 100) * (videoVolume / 100), 0, 1);
              el.volume = effectiveVideo;
              el.muted = effectiveVideo <= 0;
              if (time > 0 && (!Number.isFinite(d) || time <= d)) {
                try {
                  el.currentTime = time;
                } catch {
                  // ignore
                }
              }
              nowRef.current = time;
              setNow(time);
              if (shouldPlay && !latest.current.blocked) {
                void el.play().catch(() => {});
              }
              return;
            }

            if (props.startAt) {
              el.currentTime = props.startAt;
              setNow(props.startAt);
            }
            props.onReady?.();

            // Auto-repair legacy headerless VBR MP3s (where Chrome's duration drifts > 1.2s from frame-exact duration)
            // by prepending a valid Xing VBR TOC header in-memory so every seek/checkpoint stays sample-accurate!
            if (
              props.audioSrc &&
              !repairedAudioUrl &&
              repairAttemptedSrcRef.current !== props.audioSrc &&
              timedDuration > 0 &&
              Number.isFinite(d) &&
              Math.abs(d - timedDuration) > 1.2
            ) {
              const srcToFix = props.audioSrc;
              repairAttemptedSrcRef.current = srcToFix;
              void fetch(srcToFix)
                .then((res) => (res.ok ? res.arrayBuffer() : null))
                .then((buf) => {
                  if (!buf || repairAttemptedSrcRef.current !== srcToFix) return;
                  const fixed = ensureSeekableMp3(new Uint8Array(buf));
                  if (!fixed.addedHeader) return;
                  const curEl = audioRef.current;
                  pendingRestoreRef.current = {
                    time: curEl ? curEl.currentTime : nowRef.current,
                    shouldPlay: Boolean(curEl && !curEl.paused && !latest.current.blocked),
                  };
                  const blobUrl = URL.createObjectURL(
                    new Blob([new Uint8Array(fixed.bytes)], { type: 'audio/mpeg' }),
                  );
                  setRepairedAudioUrl(blobUrl);
                })
                .catch(() => {});
            }
          }}
          onPlay={(e) => {
            if (latest.current.blocked) {
              e.currentTarget.pause();
              return;
            }
            useWallClockRef.current = false;
            setPlaying(true);
          }}
          onPause={() => {
            if (!useWallClockRef.current) setPlaying(false);
          }}
          onError={() => {
            props.onReady?.();
            if (playing) {
              useWallClockRef.current = true;
            }
          }}
          onSeeked={(e) => {
            if (!useWallClockRef.current) {
              nowRef.current = e.currentTarget.currentTime;
              setNow(e.currentTarget.currentTime);
              props.onTime?.(e.currentTarget.currentTime);
            }
          }}
          onEnded={(e) => {
            // If audio stream ended earlier than remaining boards, continue smoothly via 60fps wall clock!
            if (e.currentTarget.currentTime < compiled.totalDuration - 0.8 && !latest.current.blocked) {
              useWallClockRef.current = true;
              setPlaying(true);
              return;
            }
            useWallClockRef.current = false;
            setPlaying(false);
            bgmAudioRef.current?.pause();
            props.onEnd?.();
          }}
        />
        <audio
          ref={bgmAudioRef}
          src="/audio/pdf-lecture-bgm.mp3"
          loop
          preload="auto"
          aria-hidden="true"
        />

        {/* Interactive Board Chapter Pills — hidden in fullscreen so only the whiteboard is shown */}
        {!isFullscreen && !props.compact && (uniqueBoardTabs.length > 1 || props.feinSketch) && (
          <div
            aria-label="Các bảng trong bài giảng"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '7px 12px',
              background: '#e5e7eb',
              borderBottom: '1px solid rgba(0,0,0,0.06)',
            }}
          >
            <div className="rf-slide-strip" style={{ flex: 1, minWidth: 0, paddingBottom: 2 }}>
              {uniqueBoardTabs.map((bTab, idx) => {
                const isCurrent = coDrawMode === 'board' && renderState?.page.boardIndex === bTab.boardIndex;
                const lockedFuture = Boolean(props.controlsLocked && bTab.startTime > now + 0.1);
                const pillColor =
                  bTab.kind === 'example' ? '#b45309' : bTab.kind === 'summary' ? '#15803d' : '#1267d6';
                return (
                  <button
                    key={`${bTab.boardIndex}-${idx}`}
                    type="button"
                    className="rf-slide-strip-pill"
                    disabled={lockedFuture}
                    onClick={() => {
                      setCoDrawMode('board');
                      if (props.controlsLocked) {
                        seekInternal(bTab.startTime);
                      } else {
                        jumpTo(bTab.startTime);
                      }
                    }}
                    title={bTab.title}
                    style={{
                      border: isCurrent ? `1.5px solid ${pillColor}` : '1px solid rgba(0,0,0,0.1)',
                      background: isCurrent ? '#ffffff' : 'rgba(255,255,255,0.78)',
                      color: isCurrent ? pillColor : '#475569',
                      borderRadius: 999,
                      padding: '4px 10px',
                      fontSize: '0.73rem',
                      fontWeight: isCurrent ? 600 : 500,
                      cursor: lockedFuture ? 'default' : 'pointer',
                    }}
                  >
                    {bTab.kind === 'example' ? 'Ví dụ · ' : bTab.kind === 'summary' ? 'Tóm tắt · ' : `${idx + 1}. `}
                    {formatBoardPillTitle(bTab.title, 26)}
                  </button>
                );
              })}
            </div>

            {props.feinSketch && (
              <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6, pointerEvents: 'auto' }}>
                <button
                  type="button"
                  onClick={() => setCoDrawMode('board')}
                  style={{
                    border: coDrawMode === 'board' ? '1.5px solid #e11d48' : '1px solid rgba(0,0,0,0.12)',
                    background: coDrawMode === 'board' ? '#fff1f2' : '#ffffff',
                    color: '#be123c',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  🔴 Bút đỏ Fein trên bảng chính
                </button>
                <button
                  type="button"
                  onClick={() => setCoDrawMode('subboard')}
                  style={{
                    border: coDrawMode === 'subboard' ? '1.5px solid #1267d6' : '1px solid rgba(0,0,0,0.12)',
                    background: coDrawMode === 'subboard' ? '#eff6ff' : '#ffffff',
                    color: '#0b3b66',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  ✏️ Sơ đồ phụ Fein vẽ
                </button>
                {props.onDismissSketch && (
                  <button
                    type="button"
                    onClick={props.onDismissSketch}
                    aria-label="Ẩn nét vẽ Fein"
                    style={{
                      border: '1px solid rgba(0,0,0,0.12)',
                      background: '#ffffff',
                      color: '#52637a',
                      borderRadius: 999,
                      padding: '4px 9px',
                      fontSize: '0.73rem',
                      cursor: 'pointer',
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Non-occluding Red Marker Callout Strip above the Board (NEVER covers slide content!) */}
        {props.feinSketch && coDrawMode === 'board' && (
          <div
            style={{
              padding: '7px 14px',
              background: '#fff1f2',
              borderBottom: '1px solid #fecdd3',
              color: '#9f1239',
              fontSize: '0.8rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span>🔴 {props.feinSketch.annotations?.[0]?.label || props.feinSketch.title}</span>
            <button
              type="button"
              onClick={() => setCoDrawMode('subboard')}
              style={{
                border: '1px solid #fda4af',
                background: '#ffffff',
                color: '#be123c',
                borderRadius: 999,
                padding: '2px 10px',
                fontSize: '0.73rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              Xem sơ đồ phụ Fein vẽ →
            </button>
          </div>
        )}

        {props.feinSketch && coDrawMode === 'subboard' ? (
          <div style={{ padding: '10px', pointerEvents: 'auto' }}>
            <FeinCoDrawBoard sketch={props.feinSketch} onClose={() => setCoDrawMode('board')} compact />
          </div>
        ) : (
        <div
          style={{
            position: 'relative',
            width: '100%',
            ...(isFullscreen
              ? {
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }
              : undefined),
          }}
        >
          <svg
            viewBox={isFullscreen ? `${BOARD.x} ${BOARD.y} ${BOARD.w} ${BOARD.h}` : `0 0 ${W} ${H}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={props.title}
            onClick={togglePlay}
            style={{
              width: '100%',
              height: isFullscreen ? '100%' : 'auto',
              maxHeight: isFullscreen ? '100%' : undefined,
              display: 'block',
              cursor: props.controlsLocked ? 'default' : 'pointer',
            }}
          >
          <defs>
            <pattern id="wbDots" width="28" height="28" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill="#e2e2dc" />
            </pattern>
            <clipPath id="wbBoardSafeClip">
              <rect x={BOARD.x + 6} y={BOARD.y + 6} width={BOARD.w - 12} height={BOARD.h - 12} rx="14" />
            </clipPath>
          </defs>

          <rect width={W} height={H} fill={isFullscreen ? boardFill : '#ececea'} />
          {!isFullscreen && (
            <>
              <text x="42" y="42" fontFamily={UI} fontSize="16" fontWeight="700" fill="#0071e3">
                {props.title}
              </text>
              <text x="42" y="64" fontFamily={UI} fontSize="13" fill={COLORS.muted}>
                {renderState?.page.kind === 'example'
                  ? 'Ví dụ giải chi tiết từng bước'
                  : renderState?.page.kind === 'summary'
                    ? 'Tổng kết kiến thức trọng tâm'
                    : 'Bài giảng lý thuyết bảng trắng · Bấm vào dòng bất kỳ trên bảng để nghe lại'}
              </text>

              {/* Progress hairline */}
              <rect x="42" y="74" width="1196" height="4" rx="2" fill="#d4d4ce" />
              <rect
                x="42"
                y="74"
                width={1196 * clamp(now / effectiveDuration, 0, 1)}
                height="4"
                rx="2"
                fill="#0071e3"
              />
            </>
          )}

          {/* Whiteboard Surface */}
          <rect
            x={BOARD.x}
            y={BOARD.y}
            width={BOARD.w}
            height={BOARD.h}
            rx="18"
            fill={boardFill}
            stroke="#d6d6d0"
            strokeWidth="1.5"
          />
          <rect x={BOARD.x} y={BOARD.y} width={BOARD.w} height={BOARD.h} rx="18" fill="url(#wbDots)" />

          {/* Kind Badge */}
          {renderState?.page.kind === 'example' && (
            <g>
              <rect x="1096" y="106" width="126" height="32" rx="16" fill="#fef3c7" />
              <text x="1159" y="127" textAnchor="middle" fontFamily={UI} fontSize="14" fontWeight="700" fill={COLORS.amber}>
                VÍ DỤ
              </text>
            </g>
          )}
          {renderState?.page.kind === 'summary' && (
            <g>
              <rect x="1096" y="106" width="126" height="32" rx="16" fill="#dcfce7" />
              <text x="1159" y="127" textAnchor="middle" fontFamily={UI} fontSize="14" fontWeight="700" fill={COLORS.green}>
                TÓM TẮT
              </text>
            </g>
          )}

          <g clipPath="url(#wbBoardSafeClip)">
          {/* Underlay Highlights */}
          {renderState?.drawnOps
            .filter((d) => d.op.kind === 'fill' && d.op.under)
            .map(({ op, p }) => {
              if (op.kind !== 'fill') return null;
              const w = op.grow ? op.w * p : op.w;
              return (
                <rect
                  key={op.id}
                  x={op.x}
                  y={op.y}
                  width={w}
                  height={op.h}
                  rx={op.rx}
                  fill={op.fill}
                  fillOpacity={op.opacity * (op.grow ? 1 : p)}
                />
              );
            })}

          {/* Ink Fills, Sketched Strokes & Handwritten Text */}
          {renderState?.drawnOps
            .filter((d) => !(d.op.kind === 'fill' && d.op.under))
            .map(({ op, p }) => {
              if (op.kind === 'fill') {
                const w = op.grow ? op.w * p : op.w;
                return (
                  <rect
                    key={op.id}
                    x={op.x}
                    y={op.y}
                    width={w}
                    height={op.h}
                    rx={op.rx}
                    fill={op.fill}
                    fillOpacity={op.opacity * (op.grow ? 1 : p)}
                  />
                );
              }
              if (op.kind === 'poly') {
                if (op.pts.length < 3) return null;
                return (
                  <path
                    key={op.id}
                    d={`${pathD(op.pts)} Z`}
                    fill={op.fill}
                    fillOpacity={op.opacity * easeOutCubic(p)}
                  />
                );
              }
              if (op.kind === 'stroke') {
                const pts = partialPts(op.pts, p);
                if (pts.length < 2) return null;
                let arrowD = '';
                if (op.arrowHead && p >= 0.99) {
                  const a = op.pts[op.pts.length - 2];
                  const b = op.pts[op.pts.length - 1];
                  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
                  const s = 13;
                  const l = [b[0] - Math.cos(ang - 0.45) * s, b[1] - Math.sin(ang - 0.45) * s];
                  const r = [b[0] - Math.cos(ang + 0.45) * s, b[1] - Math.sin(ang + 0.45) * s];
                  arrowD = `M${l[0].toFixed(1)} ${l[1].toFixed(1)} L${b[0].toFixed(1)} ${b[1].toFixed(1)} L${r[0].toFixed(1)} ${r[1].toFixed(1)}`;
                }
                return (
                  <g key={op.id}>
                    <path
                      d={pathD(pts)}
                      fill="none"
                      stroke={op.color}
                      strokeWidth={op.width}
                      strokeDasharray={op.dashed ? '6 6' : undefined}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {arrowD && (
                      <path
                        d={arrowD}
                        fill="none"
                        stroke={op.color}
                        strokeWidth={op.width}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                  </g>
                );
              }

              // Interactive Text Line (click to jump right to when lecturer wrote it!)
              const fam = op.font === 'mono' ? MONO : op.font === 'ui' ? UI : HAND;
              const totalChars = op.lines.reduce((s, l) => s + l.length, 0) || 1;
              let shownChars = p * totalChars;

              return (
                <g
                  key={op.id}
                  onClick={(e) => {
                    if (!props.controlsLocked && !props.blocked) {
                      e.stopPropagation();
                      jumpTo(op.stepStart);
                    }
                  }}
                  style={{ cursor: props.controlsLocked ? 'default' : 'pointer' }}
                >
                  <title>Bấm để nghe lại từ {stamp(op.stepStart)}</title>
                  {op.lines.map((line, li) => {
                    const lineLen = line.length || 1;
                    const lp = clamp(shownChars / lineLen, 0, 1);
                    shownChars -= lineLen;
                    if (lp <= 0) return null;
                    const ly = op.y + li * op.lh;
                    const estW = op.widths[li] || 10;
                    const safeBoundW =
                      op.maxWidth ??
                      (op.anchor === 'middle'
                        ? Math.min((op.x - (BOARD.x + 12)) * 2, (BOARD.x + BOARD.w - 12 - op.x) * 2)
                        : op.anchor === 'end'
                          ? op.x - (BOARD.x + 12)
                          : BOARD.x + BOARD.w - 16 - op.x);
                    const clampW = Math.max(20, safeBoundW);
                    // Scale fontSize proportionally instead of distorting glyphs horizontally with textLength/lengthAdjust!
                    const effectiveSize =
                      estW > clampW
                        ? Math.max(12, Math.round(op.size * (clampW / estW) * 10) / 10)
                        : op.size;
                    const renderedW = estW > clampW ? clampW : estW;
                    const left =
                      op.anchor === 'middle'
                        ? op.x - renderedW / 2
                        : op.anchor === 'end'
                          ? op.x - renderedW
                          : op.x;
                    const clipId = `clip-${op.id}-${li}`;
                    return (
                      <g key={li}>
                        {lp < 1 && (
                          <clipPath id={clipId}>
                            <rect
                              x={left - 4}
                              y={ly - effectiveSize * 1.12}
                              width={renderedW * lp + 8}
                              height={effectiveSize * 1.56}
                            />
                          </clipPath>
                        )}
                        <text
                          x={op.x}
                          y={ly}
                          fontFamily={fam}
                          fontSize={effectiveSize}
                          fill={op.color}
                          textAnchor={
                            op.anchor === 'middle' ? 'middle' : op.anchor === 'end' ? 'end' : undefined
                          }
                          clipPath={lp < 1 ? `url(#${clipId})` : undefined}
                        >
                          {line}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </g>

          {/* Fein Co-Drawing Direct Red/Gold Marker Annotations on Main Whiteboard */}
          {props.feinSketch && coDrawMode === 'board' && renderState && annotProg > 0 && (() => {
            const textOps = renderState.drawnOps
              .map((d) => d.op)
              .filter((o): o is Extract<DrawOp, { kind: 'text' }> => o.kind === 'text');
            const ann = props.feinSketch.annotations?.[0];
            let targetBox: BBox | null = null;
            if (ann?.matchText) {
              const needle = ann.matchText.slice(0, 18).toLowerCase();
              const matched = textOps.find((o) => o.lines.join(' ').toLowerCase().includes(needle));
              if (matched) targetBox = matched.bbox;
            }
            if (!targetBox && textOps.length > 0) {
              const idx = clamp(ann?.targetIndex ?? textOps.length - 1, 0, textOps.length - 1);
              targetBox = textOps[idx]?.bbox || null;
            }
            if (!targetBox) {
              targetBox = { x: 140, y: 240, w: 540, h: 58 };
            }
            const loopPts = partialPts(
              ellipsePts(
                targetBox.x + targetBox.w / 2,
                targetBox.y + targetBox.h / 2,
                Math.min(480, targetBox.w / 2 + 28),
                targetBox.h / 2 + 20,
                hashSeed(props.feinSketch.id),
              ),
              annotProg,
            );
            const tip = loopPts[loopPts.length - 1];
            const label = ann?.label || props.feinSketch.title;
            const noteX = 870;
            const noteY = clamp(targetBox.y - 12, 118, 520);
            return (
              <g aria-label="Nét bút đỏ Fein khoanh trực tiếp trên bảng">
                <rect
                  x={targetBox.x - 8}
                  y={targetBox.y - 4}
                  width={(targetBox.w + 16) * annotProg}
                  height={targetBox.h + 10}
                  rx="8"
                  fill="#fde047"
                  fillOpacity="0.28"
                />
                {loopPts.length >= 2 && (
                  <path
                    d={pathD(loopPts)}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {annotProg < 1 && tip && (
                  <g transform={`translate(${tip[0]} ${tip[1]}) rotate(-28)`}>
                    <rect x="-6.5" y="-72" width="13" height="54" rx="4.5" fill="#0b3b66" />
                    <rect x="-6.5" y="-28" width="13" height="9" fill="#f2b705" />
                    <polygon points="-6.5,-17 6.5,-17 0,0" fill="#e11d48" />
                  </g>
                )}
              </g>
            );
          })()}

          {/* Eraser Wipe Between Boards */}
          {renderState && renderState.wipeProgress > 0 && (
            <g>
              <rect
                x={BOARD.x}
                y={BOARD.y}
                width={BOARD.w * renderState.wipeProgress}
                height={BOARD.h}
                rx="18"
                fill={renderState.nextKind === 'example' ? '#fffdf5' : '#ffffff'}
              />
              <g
                transform={`translate(${BOARD.x + BOARD.w * renderState.wipeProgress} ${BOARD.y + BOARD.h / 2})`}
              >
                <rect x="-28" y="-66" width="56" height="132" rx="12" fill="#374151" />
                <rect x="-28" y="38" width="56" height="28" rx="7" fill="#9ca3af" />
              </g>
            </g>
          )}

          {/* Animated Pen / Caret (hidden completely once writing finishes) */}
          {renderState?.penHead && renderState.wipeProgress === 0 && (
            <>
              {renderState.penHead.mode === 'caret' ? (
                <rect
                  x={renderState.penHead.x + 2}
                  y={renderState.penHead.y}
                  width={(renderState.penHead.size || 22) * 0.55}
                  height={(renderState.penHead.size || 22) * 1.1}
                  fill="#60a5fa"
                  fillOpacity="0.88"
                />
              ) : (
                <g transform={`translate(${renderState.penHead.x} ${renderState.penHead.y}) rotate(-32)`}>
                  <rect x="-6.5" y="-74" width="13" height="56" rx="4.5" fill="#1f2937" />
                  <rect x="-6.5" y="-28" width="13" height="9" fill="#0071e3" />
                  <polygon points="-6.5,-17 6.5,-17 0,0" fill="#4b5563" />
                </g>
              )}
            </>
          )}

          {/* Big Center Play Button when Paused at Start */}
          {!playing && !props.controlsLocked && now < 0.25 && (
            <g style={{ pointerEvents: 'none' }}>
              <circle cx="640" cy="340" r="42" fill="#0071e3" fillOpacity="0.92" />
              <polygon points="628,318 628,362 664,340" fill="#ffffff" />
            </g>
          )}
          </svg>
          <canvas
            ref={fxCanvasRef}
            width={W}
            height={H}
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              display: 'block',
              pointerEvents: 'none',
            }}
          />
        </div>
        )}

        {/* Responsive HTML Live Synchronized Caption Bar (Zero Clipping on Desktop & Mobile) */}
        {showCaptions && renderState?.caption && (
          <div
            aria-live="off"
            style={{
              background: '#0f172a',
              color: '#f8fafc',
              padding: '9px 16px',
              fontSize: 'clamp(0.82rem, 1.35vw, 0.94rem)',
              lineHeight: 1.48,
              textAlign: 'center',
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              wordBreak: 'break-word',
              borderTop: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <MathText text={renderState.caption} />
          </div>
        )}

        {/* Sleek Apple Minimalist Control Bar (or Clear Fein Checkpoint Pause Banner when locked) */}
        {props.controlsLocked ? (
          <div
            role="status"
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              background: '#eff6ff',
              borderTop: '1px solid #bfdbfe',
              color: '#0b3b66',
              fontSize: '0.81rem',
              fontWeight: 600,
            }}
          >
            <span>
              ⏸ Điểm dừng đối thoại cùng Fein ({stamp(now)} / {stamp(effectiveDuration)}) — Trả lời câu hỏi của Fein ở khung đối thoại để mở tiếp bảng kế tiếp!
            </span>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              padding: '8px 14px',
              background: 'rgba(241, 245, 249, 0.88)',
              borderTop: '1px solid rgba(0,0,0,0.07)',
              fontSize: '0.8rem',
            }}
          >
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="w-8 !px-0 bg-[#0071e3] text-white"
              aria-label={playing ? 'Tạm dừng' : 'Phát bài giảng'}
              icon={playing ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
              onClick={togglePlay}
            />

            <span style={{ fontVariantNumeric: 'tabular-nums', color: '#1d1d1f', fontWeight: 500, whiteSpace: 'nowrap', fontSize: props.compact ? '0.73rem' : '0.8rem' }}>
              {stamp(now)} / {stamp(effectiveDuration)}
            </span>

            <input
              type="range"
              aria-label="Thanh thời gian bài giảng"
              min={0}
              max={effectiveDuration}
              step={0.1}
              value={Math.min(now, effectiveDuration)}
              onChange={(e) => seekInternal(Number(e.currentTarget.value))}
              style={{ flex: 1, minWidth: 0, width: '100%', accentColor: '#0071e3', cursor: 'pointer' }}
            />

            <GlassPopover from="top" tempo="quick">
              <GlassPopoverTrigger
                aria-label={`Âm lượng (${masterVolume}%)`}
                title="Điều chỉnh âm lượng Master, Video và Nhạc nền"
                className="!h-8 !px-3 text-xs font-semibold text-[#0b3b66] bg-white/80 inline-flex items-center gap-1.5 shrink-0"
              >
                {masterVolume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                <span>{masterVolume}%</span>
              </GlassPopoverTrigger>
              <GlassPopoverContent over="edge" side="top" className="w-72">
                <GlassPopoverTitle>Điều chỉnh âm lượng</GlassPopoverTitle>
                <div className="grid gap-4 py-2">
                  <RangeSlider
                    label="Master volume (%)"
                    min={0}
                    max={100}
                    step={1}
                    value={masterVolume}
                    onChange={(v) => setMasterVolume(Math.max(0, Math.min(100, Math.round(v))))}
                    size="sm"
                    startIcon="volume"
                  />
                  <RangeSlider
                    label="Video volume (%)"
                    min={0}
                    max={100}
                    step={1}
                    value={videoVolume}
                    onChange={(v) => setVideoVolume(Math.max(0, Math.min(100, Math.round(v))))}
                    size="sm"
                    startIcon="volume"
                  />
                  <div>
                    <RangeSlider
                      label="Background music (%)"
                      min={0}
                      max={100}
                      step={1}
                      value={bgmVolume}
                      onChange={(v) => setBgmVolume(Math.max(0, Math.min(100, Math.round(v))))}
                      size="sm"
                      startIcon="volume"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Âm lượng nền rất nhẹ (tối đa 1.5% gốc ở mức 100%)
                    </p>
                  </div>
                </div>
                <div className="flex justify-end pt-1">
                  <GlassPopoverClose variant="solid">Xong</GlassPopoverClose>
                </div>
              </GlassPopoverContent>
            </GlassPopover>

            <GlassButtonGroup aria-label="Tuỳ chọn trình phát bảng trắng" size="sm" material="tinted" className="bg-white/85 shrink-0">
              {!props.compact && (
                <GlassButtonGroupItem
                  onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
                  aria-label={`Tốc độ giảng ${SPEEDS[speedIdx]}x`}
                  title="Tốc độ giảng"
                  className="text-[#1d1d1f] font-semibold text-xs"
                >
                  {SPEEDS[speedIdx]}×
                </GlassButtonGroupItem>
              )}

              <GlassButtonGroupItem
                aria-label="Bật tắt phụ đề"
                aria-pressed={showCaptions}
                onClick={() => setShowCaptions((c) => !c)}
                className={showCaptions ? 'text-[#0071e3]' : 'text-[#6e6e73]'}
              >
                <Subtitles size={14} />
              </GlassButtonGroupItem>

              <GlassButtonGroupItem
                aria-label="Toàn màn hình"
                onClick={() => {
                  if (!document.fullscreenElement) {
                    void stageRef.current?.requestFullscreen?.().catch(() => {});
                  } else {
                    void document.exitFullscreen?.().catch(() => {});
                  }
                }}
                className="text-[#1d1d1f]"
              >
                <Maximize2 size={14} />
              </GlassButtonGroupItem>
            </GlassButtonGroup>
          </div>
        )}
      </div>
    );
  },
);
