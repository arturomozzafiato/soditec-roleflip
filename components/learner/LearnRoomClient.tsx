'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Suspense } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock3,
  Compass,
  Flag,
  GraduationCap,
  HelpCircle,
  ListChecks,
  MapPin,
  Play,
  Presentation,
  RotateCcw,
  ScanSearch,
  UserRound,
} from 'lucide-react';
import { FeinHelp } from '@/components/learner/FeinHelp';
import { FeinAvatar } from '@/components/learner/FeinAvatar';
import { LessonTranscript } from '@/components/learner/LessonTranscript';
import { CheckpointConversation, inputChoices } from '@/components/learner/CheckpointConversation';
import { LessonPlayer, type Playback } from '@/components/learner/Player';
import { MathText } from '@/components/MathText';
import { FeinCoDrawBoard, WhiteboardStage } from '@/components/WhiteboardStage';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { StudyReport } from '@/components/learner/StudyReport';
import { pingTtsWarmup, type AudioServices, type InputMode } from '@/components/learner/useSpeech';
import { DEFAULT_FEIN_VOICE_ID } from '@/lib/fein-voice-profiles';
import {
  modeNames,
  stamp,
  type Checkpoint,
  type FeinCoDrawSketch,
  type PrerequisiteBridge,
  type StudentLesson,
  type StudentSession,
} from '@/lib/types';
import { deadline, unlockVoicePlayer } from '@/lib/voice-player';
import '@/components/learner/learner.css';

type SessionResponse = { session: StudentSession; lesson?: StudentLesson };
type Saved = { id: string; second: number; mode: InputMode };
const blankServices = { tts: false, stt: false };
const activityIcons = { teach: Presentation, trap: ScanSearch, apply: ListChecks };
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? { cache: 'no-store', signal: deadline(30_000) }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: deadline(60_000),
        },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new RequestError(
      result.error || 'Chưa kết nối được với lớp học. Hãy thử lại.',
      response.status,
    );
  return result;
}
function getSaved(key: string): Saved | null {
  try {
    const item = JSON.parse(localStorage.getItem(key) || 'null') as Saved | null;
    return item && typeof item.id === 'string' ? item : null;
  } catch {
    return null;
  }
}
function save(key: string, item: Saved) {
  try {
    localStorage.setItem(key, JSON.stringify(item));
  } catch {
    /* Learning continues without a local bookmark. */
  }
}
function message(error: unknown) {
  return error instanceof RequestError ? error.message : 'Kết nối bị gián đoạn. Hãy thử lại.';
}

function LoadingRoom() {
  return (
    <div className="rf-load-skeleton" role="status">
      <span>Đang mở bài học…</span>
      <i />
      <i />
      <i />
    </div>
  );
}

function CheckpointOutline({
  checkpoints,
  completed,
  activeId,
  onReview,
}: {
  checkpoints: Checkpoint[];
  completed: string[];
  activeId?: string;
  onReview?: (checkpoint: Checkpoint) => void;
}) {
  return (
    <ol>
      {checkpoints.map((cp, i) => {
        const done = completed.includes(cp.id);
        const Icon = activityIcons[cp.mode];
        const label = (
          <>
            <small>
              {stamp(cp.at)} · {modeNames[cp.mode]}
            </small>
            <strong>{cp.title}</strong>
          </>
        );
        return (
          <li
            className={'rf-mode-' + cp.mode + (activeId === cp.id ? ' rf-current' : done ? ' rf-checked' : '')}
            key={cp.id}
          >
            <span className="rf-step" role="img" aria-label={done ? 'Hoàn thành' : 'Điểm dừng ' + (i + 1)}>
              {done ? <Check size={17} /> : <Icon size={18} />}
            </span>
            {done && onReview ? (
              <button type="button" className="rf-outline-jump" title="Xem lại đoạn này" onClick={() => onReview(cp)}>
                {label}
              </button>
            ) : (
              <div>{label}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function LearnRoomClient() {
  return (
    <Suspense fallback={<main className="rf-learner"><LoadingRoom /></main>}>
      <LessonRoute />
    </Suspense>
  );
}

interface BridgeContext {
  fromLessonId: string;
  fromTitle: string;
  returnAt: number;
  returnSessionId: string;
  clipStart: number;
  clipEnd: number;
}

function LessonRoute() {
  const params = useParams<{ id: string }>();
  const sp = useSearchParams();
  const sessionId = sp.get('session');
  const resumeAtRaw = sp.get('resumeAt');
  const resumeAt = resumeAtRaw !== null && Number.isFinite(Number(resumeAtRaw)) ? Number(resumeAtRaw) : null;
  const bridgeFrom = sp.get('bridgeFrom');
  const bridge: BridgeContext | null = bridgeFrom
    ? {
        fromLessonId: bridgeFrom,
        fromTitle: sp.get('bridgeTitle') || 'Bài học trước',
        returnAt: Math.max(0, Number(sp.get('bridgeAt') || 0)),
        returnSessionId: sp.get('bridgeSession') || '',
        clipStart: Math.max(0, Number(sp.get('bridgeStart') || 0)),
        clipEnd: Math.max(5, Number(sp.get('bridgeEnd') || 35)),
      }
    : null;
  return (
    <Classroom
      key={params.id + (sessionId || '') + (bridgeFrom || '')}
      lessonId={params.id}
      requestedId={sessionId}
      resumeAt={resumeAt}
      bridge={bridge}
    />
  );
}

function Classroom({
  lessonId,
  requestedId,
  resumeAt,
  bridge,
}: {
  lessonId: string;
  requestedId: string | null;
  resumeAt: number | null;
  bridge: BridgeContext | null;
}) {
  const key = 'roleflip:lesson:' + lessonId;
  const [lesson, setLesson] = useState<StudentLesson | null>(null);
  const [session, setSession] = useState<StudentSession | null>(null);
  const [active, setActive] = useState<Checkpoint | null>(null);
  const [activeSketch, setActiveSketch] = useState<FeinCoDrawSketch | null>(null);
  const [kgData, setKgData] = useState<{
    prerequisites: PrerequisiteBridge[];
    unlocks: Array<{ lessonId: string; lessonTitle: string; courseTitle?: string }>;
  }>({ prerequisites: [], unlocks: [] });
  const [review, setReview] = useState<Checkpoint | null>(null);
  const [newAttempt, setNewAttempt] = useState(false);
  const [mode, setMode] = useState<InputMode>('voice');
  /** Off until the learner has allowed the microphone, so the browser never asks before they tap it. */
  const [autoMic, setAutoMic] = useState(false);
  const [helpAt, setHelpAt] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [atEnd, setAtEnd] = useState(false);
  const [services, setServices] = useState<AudioServices>(blankServices);
  const [ready, setReady] = useState(false);
  const playback = useRef<Playback>(null);
  const videoArea = useRef<HTMLDivElement>(null);
  const currentSession = useRef<StudentSession | null>(null);
  const gate = useRef<Checkpoint | null>(null);
  const prefetchedPrompts = useRef<Set<string>>(new Set());
  const lastPlayback = useRef(0);
  const [practice, setPractice] = useState<StudentSession | null>(null);
  const reviewClip = useRef<Checkpoint | null>(null);
  const bookmark = useRef(0);
  const lastSaved = useRef(-1);
  const lastServerSync = useRef(0);
  const finishPending = useRef(false);
  const endedBehindGate = useRef(false);
  const clipStopped = useRef(false);
  /** Set when the learner comes back to a lesson they finished: the board first, their results under it. */
  const [revisiting, setRevisiting] = useState(false);
  const limit = playback.current?.duration() || lesson?.duration || 0;

  useEffect(() => {
    void navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((permission) => {
        if (permission.state === 'granted') setAutoMic(true);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    let disposed = false;
    async function open() {
      setLoadError('');
      try {
        if (bridge) {
          // Bridge Mode ALWAYS runs as an uninterrupted remedial excerpt without triggering target checkpoints!
          const material = (
            await request<{ lesson: StudentLesson }>('/api/lessons/' + encodeURIComponent(lessonId))
          ).lesson;
          if (disposed) return;
          currentSession.current = null;
          setSession(null);
          gate.current = null;
          setActive(null);
          bookmark.current = bridge.clipStart;
          setElapsed(Math.floor(bridge.clipStart));
          setLesson(material);
          return;
        }
        const local = getSaved(key);
        const saved: Saved | null =
          requestedId && requestedId !== local?.id ? { id: requestedId, second: 0, mode: 'voice' } : local;
        let restored: SessionResponse | null = null;
        let preloadedLesson: StudentLesson | null = null;
        if (saved && requestedId) {
          restored = await request<SessionResponse>('/api/sessions/' + encodeURIComponent(saved.id));
          if (restored.session.lessonId !== lessonId) {
            throw new RequestError('Lượt học này không thuộc bài giảng đang mở.', 404);
          }
        } else {
          const check = await request<{
            lesson: StudentLesson;
            restoredSession?: StudentSession | null;
          }>(
            '/api/lessons/' +
              encodeURIComponent(lessonId) +
              (saved ? '?sessionId=' + encodeURIComponent(saved.id) : ''),
          );
          preloadedLesson = check.lesson;
          if (check.restoredSession && check.restoredSession.lessonId === lessonId) {
            restored = { lesson: check.lesson, session: check.restoredSession };
          } else if (saved) {
            try {
              localStorage.removeItem(key);
            } catch {
              // ignore storage errors
            }
          }
        }
        const material =
          restored?.lesson ||
          preloadedLesson ||
          (await request<{ lesson: StudentLesson }>('/api/lessons/' + encodeURIComponent(lessonId)))
            .lesson;
        if (disposed) return;

        // Auto-start session seamlessly for logged-in users so they enter the interactive video immediately
        let activeRestored = restored;
        if (!activeRestored && !requestedId) {
          try {
            const me = await request<{ user: { name?: string } | null }>('/api/auth/me');
            if (disposed) return;
            if (me?.user?.name) {
              setName(me.user.name);
              const started = await request<SessionResponse>('/api/sessions', {
                lessonId,
                name: me.user.name,
              });
              if (disposed) return;
              activeRestored = { lesson: material, session: started.session };
            }
          } catch {
            // Fall back to guest join form if auto-start fails
          }
        }

        if (activeRestored) {
          const restoredSession = activeRestored.session;
          // Find any active/unpassed checkpoint that already has turns or matches resumeAt/saved position
          const pendingTurnCp = !restoredSession.finishedAt
            ? material.checkpoints.find(
                (cp) =>
                  !restoredSession.completed.includes(cp.id) &&
                  restoredSession.turns.some((t) => t.checkpointId === cp.id),
              )
            : undefined;
          const completedAts = material.checkpoints
            .filter((cp) => restoredSession.completed.includes(cp.id))
            .map((cp) => cp.at);
          const lastCompletedAt = completedAts.length > 0 ? Math.max(...completedAts) : null;
          const nextUncompletedCp = material.checkpoints.find(
            (cp) => !restoredSession.completed.includes(cp.id),
          );
          const localSecond =
            saved && saved.id === restoredSession.id && Number.isFinite(saved.second)
              ? saved.second
              : 0;
          const bestSavedSec = Math.max(
            localSecond,
            restoredSession.lastPositionSec ?? 0,
            lastCompletedAt !== null ? lastCompletedAt + 0.25 : 0,
          );
          const clampedSec = nextUncompletedCp
            ? Math.min(bestSavedSec, nextUncompletedCp.at)
            : bestSavedSec;
          const initialSec =
            resumeAt !== null
              ? Math.max(0, resumeAt)
              : pendingTurnCp
                ? pendingTurnCp.at
                : Math.max(0, clampedSec);
          bookmark.current = initialSec;
          lastPlayback.current = initialSec;
          setElapsed(Math.floor(bookmark.current));
          const restoredMode =
            saved && inputChoices.some((choice) => choice.mode === saved.mode) ? saved.mode : mode;
          if (saved && inputChoices.some((choice) => choice.mode === saved.mode)) setMode(saved.mode);
          save(key, { id: restoredSession.id, second: initialSec, mode: restoredMode });
          currentSession.current = restoredSession;
          setSession(restoredSession);
          setRevisiting(Boolean(restoredSession.finishedAt) && !requestedId);

          if (!restoredSession.finishedAt) {
            const dueCp =
              pendingTurnCp ||
              material.checkpoints.find(
                (cp) => !restoredSession.completed.includes(cp.id) && initialSec + 0.05 >= cp.at,
              );
            if (dueCp) {
              gate.current = dueCp;
              setActive(dueCp);
              bookmark.current = dueCp.at;
              lastPlayback.current = dueCp.at;
              setElapsed(Math.floor(dueCp.at));
              const lastTurnForCp = [...restoredSession.turns]
                .reverse()
                .find((t) => t.checkpointId === dueCp.id);
              if (lastTurnForCp?.evaluation.sketch) {
                setActiveSketch(lastTurnForCp.evaluation.sketch);
              }
            }
          }
        }
        setLesson(material);
        // Used once: a reload later on continues from the saved position instead.
        if (resumeAt !== null)
          window.history.replaceState(
            null,
            '',
            '/learn/' + encodeURIComponent(lessonId) + (requestedId ? '?session=' + encodeURIComponent(requestedId) : ''),
          );
      } catch (failure) {
        if (!disposed) setLoadError(message(failure));
      }
    }
    void open();
    void request<{
      prerequisites: PrerequisiteBridge[];
      unlocks: Array<{ lessonId: string; lessonTitle: string; courseTitle?: string }>;
    }>('/api/knowledge-graph?lessonId=' + encodeURIComponent(lessonId))
      .then((g) => {
        if (!disposed && g) setKgData(g);
      })
      .catch(() => {});
    void request<AudioServices>('/api/capabilities')
      .then((value) => {
        if (!disposed) setServices(value);
      })
      .catch(() => {});
    void request<{ user: { name?: string } | null }>('/api/auth/me')
      .then((me) => {
        if (!disposed && me?.user?.name) {
          setName((prev) => prev || me.user!.name!);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [key, lessonId, requestedId, reload]);

  function syncServerPosition(sessionId: string, sec: number) {
    if (!sessionId || !Number.isFinite(sec) || sec < 0) return;
    void fetch('/api/sessions/' + encodeURIComponent(sessionId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ second: Number(sec.toFixed(2)) }),
      keepalive: true,
    }).catch(() => {});
  }

  useEffect(() => {
    const flushPos = () => {
      const learner = currentSession.current;
      if (!learner || learner.finishedAt) return;
      const cur = playback.current?.currentTime();
      const sec = Number.isFinite(cur) ? cur! : bookmark.current;
      if (sec > 0) {
        save(key, { id: learner.id, second: sec, mode });
        syncServerPosition(learner.id, sec);
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushPos();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flushPos);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flushPos);
    };
  }, [key, mode]);

  function updateSession(value: StudentSession) {
    currentSession.current = value;
    setSession(value);
  }
  function setInputMode(value: InputMode) {
    setMode(value);
    if (value !== 'voice') setAutoMic(false);
    if (session) save(key, { id: session.id, second: bookmark.current, mode: value });
  }
  function prefetchCheckpointPrompt(sessionId: string, cp: Checkpoint | undefined) {
    if (!cp || !services.tts || prefetchedPrompts.current.has(cp.id)) return;
    prefetchedPrompts.current.add(cp.id);
    const firstSentence = cp.prompt.split(/(?<=[.!?…;])\s+/)[0]?.trim() || cp.prompt;
    void fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        text: cp.prompt,
        ...(firstSentence !== cp.prompt ? { clause: firstSentence } : {}),
        voice: DEFAULT_FEIN_VOICE_ID,
        stream: false,
      }),
    }).catch(() => {});
  }

  async function join() {
    if (!name.trim() || pending) return;
    unlockVoicePlayer();
    setPending(true);
    setError('');
    try {
      const data = await request<SessionResponse>('/api/sessions', { lessonId, name: name.trim() });
      bookmark.current = 0;
      lastPlayback.current = 0;
      lastSaved.current = -1;
      prefetchedPrompts.current.clear();
      setElapsed(0);
      setActive(null);
      gate.current = null;
      setReview(null);
      reviewClip.current = null;
      endedBehindGate.current = false;
      setAtEnd(false);
      setReady(false);
      if (data.lesson) setLesson(data.lesson);
      updateSession(data.session);
      save(key, { id: data.session.id, second: 0, mode });
      setNewAttempt(false);
      setName('');
      const firstCp = (data.lesson || lesson)?.checkpoints?.[0];
      if (firstCp && firstCp.at <= 25) {
        prefetchCheckpointPrompt(data.session.id, firstCp);
      }
      if (requestedId) window.history.replaceState(null, '', '/learn/' + encodeURIComponent(lessonId));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setPending(false);
    }
  }
  function openGate(checkpoint: Checkpoint) {
    if (gate.current) return;
    pingTtsWarmup();
    gate.current = checkpoint;
    playback.current?.pause();
    const second = Math.min(playback.current?.duration() || checkpoint.at, checkpoint.at);
    if (Math.abs((playback.current?.currentTime() ?? second) - second) > 0.5) {
      playback.current?.seek(second);
    }
    setElapsed(Math.floor(second));
    bookmark.current = second;
    if (currentSession.current) save(key, { id: currentSession.current.id, second, mode });
    setHelpAt(null);
    setActive(checkpoint);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }
  /** Pauses when an excerpt is over. Pressing play again carries on past its end. */
  function stopOnceAt(end: number, value: number) {
    if (value < end - 0.5) clipStopped.current = false;
    if (value < end || clipStopped.current) return;
    clipStopped.current = true;
    playback.current?.pause();
  }
  /** The player refuses to start until React has lifted the lock of the closing conversation. */
  function playSoon() {
    window.requestAnimationFrame(() => {
      if (!gate.current) playback.current?.play();
    });
  }
  function showPlayer() {
    if (window.matchMedia('(max-width: 960px)').matches)
      videoArea.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function reviewCheckpoint(checkpoint: Checkpoint) {
    seekTime(checkpoint.reviewStart);
    playback.current?.play();
  }
  function updateTime(value: number) {
    if (bridge) {
      setElapsed(Math.floor(value));
      stopOnceAt(bridge.clipEnd, value);
      return;
    }
    const learner = currentSession.current;
    if (!learner || !lesson || !Number.isFinite(value) || value < 0) return;
    const currentLimit = playback.current?.duration() || lesson.duration;
    if (gate.current) {
      const end = Math.min(currentLimit, gate.current.at);
      if (value >= end) {
        playback.current?.pause();
        if (value > end + 0.08) playback.current?.seek(end);
      }
      setElapsed(Math.floor(Math.min(value, end)));
      return;
    }
    lastPlayback.current = value;
    const clip = reviewClip.current;
    if (learner.finishedAt && clip) {
      stopOnceAt(Math.min(currentLimit, clip.at) - 0.02, value);
      if (value + 0.3 < clip.reviewStart) {
        playback.current?.seek(clip.reviewStart);
        return;
      }
    }
    if (gate.current) return;
    if (!learner.finishedAt) {
      const upcoming = lesson.checkpoints.find((cp) => !learner.completed.includes(cp.id));
      if (upcoming && upcoming.at - value <= 15 && upcoming.at - value > 0) {
        pingTtsWarmup();
        prefetchCheckpointPrompt(learner.id, upcoming);
      }
      const due = lesson.checkpoints.find(
        (cp) => !learner.completed.includes(cp.id) && value + 0.025 >= Math.min(currentLimit, cp.at),
      );
      if (due) {
        openGate(due);
        return;
      }
    }
    setElapsed(Math.floor(value));
    if (!learner.finishedAt && Math.floor(value) !== lastSaved.current) {
      lastSaved.current = Math.floor(value);
      bookmark.current = value;
      save(key, { id: learner.id, second: value, mode });
      if (Date.now() - lastServerSync.current >= 12_000) {
        lastServerSync.current = Date.now();
        syncServerPosition(learner.id, value);
      }
    }
  }
  async function finish() {
    const learner = currentSession.current;
    if (!learner || learner.finishedAt || finishPending.current || gate.current) return;
    finishPending.current = true;
    setPending(true);
    setAtEnd(true);
    setError('');
    try {
      const result = await request<SessionResponse>(
        '/api/sessions/' + encodeURIComponent(learner.id) + '/finish',
        {},
      );
      setRevisiting(false);
      updateSession(result.session);
      save(key, { id: learner.id, second: 0, mode });
      setElapsed(0);
      playback.current?.pause();
      playback.current?.seek(0);
    } catch (failure) {
      setError(message(failure));
    } finally {
      finishPending.current = false;
      setPending(false);
    }
  }
  function ended() {
    if (bridge) return;
    const learner = currentSession.current;
    if (!lesson || !learner || learner.finishedAt) return;
    const due = lesson.checkpoints.find((cp) => !learner.completed.includes(cp.id));
    if (gate.current || due) {
      if (due && !gate.current) openGate(due);
      endedBehindGate.current = Boolean(
        gate.current && gate.current.at >= (playback.current?.duration() || lesson.duration) - 0.3,
      );
      return;
    }
    void finish();
  }
  function resume() {
    const checkpoint = gate.current;
    gate.current = null;
    setActive(null);
    setActiveSketch(null);
    if (checkpoint) lastPlayback.current = checkpoint.at + 0.05;
    if (practice) {
      setPractice(null);
      if (reviewClip.current?.id === checkpoint?.id) return;
    }
    const learner = currentSession.current;
    const effectiveEnd = limit || lesson?.duration || 0;
    const allCompleted = Boolean(
      learner && lesson && lesson.checkpoints.every((cp) => learner.completed.includes(cp.id)),
    );
    if (
      endedBehindGate.current ||
      (!practice && allCompleted && checkpoint && checkpoint.at >= effectiveEnd - 0.5)
    ) {
      endedBehindGate.current = false;
      ended();
      return;
    }
    if (checkpoint) {
      const nextSec = Math.min(checkpoint.at + 0.08, Math.max(0, effectiveEnd));
      lastPlayback.current = nextSec;
      bookmark.current = nextSec;
      if (learner && !learner.finishedAt) {
        save(key, { id: learner.id, second: nextSec, mode });
        lastServerSync.current = Date.now();
        syncServerPosition(learner.id, nextSec);
      }
      // Avoid unnecessary byte-seeking right after checkpoint pause if audio is already sitting at checkpoint.at!
      const curPos = playback.current?.currentTime() ?? checkpoint.at;
      if (Math.abs(curPos - checkpoint.at) > 0.65) {
        playback.current?.seek(nextSec);
      }
    }
    showPlayer();
    playSoon();
  }
  function playerReady() {
    setReady(true);
    if (bridge) {
      playback.current?.seek(bridge.clipStart);
      playback.current?.play();
      return;
    }
    const clip = reviewClip.current;
    if (clip) {
      playback.current?.seek(clip.reviewStart);
      playback.current?.play();
      return;
    }
    const learner = currentSession.current;
    if (!learner || learner.finishedAt || !lesson) return;
    const next = lesson.checkpoints.find((cp) => !learner.completed.includes(cp.id));
    const duration = playback.current?.duration() || lesson.duration;
    const second = Math.min(bookmark.current, next?.at ?? Math.max(0, duration - 0.2), duration);
    lastPlayback.current = second;
    if (Math.abs((playback.current?.currentTime() ?? second) - second) > 0.5) {
      playback.current?.seek(second);
    }
    updateTime(second);
  }
  async function turn(answer: string, requestId: string) {
    if (!currentSession.current || !gate.current) throw new Error('Hãy mở lại điểm dừng.');
    try {
      if (practice) {
        const checkpointId = gate.current.id;
        const result = await request<{ evaluation: StudentSession['turns'][number]['evaluation'] }>(
          '/api/sessions/' + encodeURIComponent(practice.id) + '/practice',
          { checkpointId, answer, history: practice.turns.map((item) => item.answer), voice: DEFAULT_FEIN_VOICE_ID },
        );
        setPractice({
          ...practice,
          turns: [...practice.turns, { checkpointId, answer, evaluation: result.evaluation }],
          completed: result.evaluation.status === 'understood' || result.evaluation.unmarked ? [checkpointId] : [],
        });
        if (result.evaluation.sketch) setActiveSketch(result.evaluation.sketch);
        return;
      }
      const res = await fetch(
        '/api/sessions/' + encodeURIComponent(currentSession.current.id) + '/turn',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkpointId: gate.current.id, answer, requestId, voice: DEFAULT_FEIN_VOICE_ID, stream: true }),
          signal: deadline(60_000),
        },
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new RequestError(errBody.error || 'Chưa kết nối được với lớp học. Hãy thử lại.', res.status);
      }
      let result: SessionResponse | null = null;
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          const evt = JSON.parse(trimmed) as { type?: string; session?: StudentSession; error?: string };
          if (evt.type === 'error') throw new RequestError(evt.error || 'Chưa gửi được câu trả lời.', 400);
          if (evt.type === 'done' && evt.session) result = { session: evt.session };
        };
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf('\n');
          while (nl >= 0) {
            processLine(buf.slice(0, nl));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
          }
        }
        if (buf.trim()) processLine(buf);
      } else {
        result = (await res.json()) as SessionResponse;
      }
      if (!result) throw new RequestError('Chưa nhận được phản hồi từ Fein.', 500);
      const latestTurn = result.session.turns.at(-1);
      if (latestTurn?.evaluation.sketch) setActiveSketch(latestTurn.evaluation.sketch);
      updateSession(result.session);
    } catch (failure) {
      throw new Error(message(failure));
    }
  }
  function playReview(cp: Checkpoint) {
    lastPlayback.current = cp.reviewStart;
    reviewClip.current = cp;
    setReview(cp);
    if (ready) {
      playback.current?.seek(cp.reviewStart);
      playback.current?.play();
    }
    videoArea.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (!lesson)
    return (
      <main className="rf-learner">
        <section className="rf-load" aria-live="polite">
          {loadError ? (
            <>
              <h1>Chưa mở được bài học</h1>
              <p>{loadError}</p>
              <div className="rf-pass-actions">
                <button className="rf-primary" onClick={() => setReload((value) => value + 1)}>
                  Thử lại
                </button>
                <Link className="rf-secondary" href="/courses">
                  Về danh mục khoá học
                </Link>
              </div>
            </>
          ) : (
            <LoadingRoom />
          )}
        </section>
      </main>
    );
  const isBridgeOnly = Boolean(bridge);
  const joining = !isBridgeOnly && (!session || newAttempt);
  const finished = Boolean(session?.finishedAt);
  const showReport = finished && !joining && session;
  const nextCheckpoint =
    !joining && session ? lesson.checkpoints.find((cp) => !session.completed.includes(cp.id)) : undefined;
  const captions = '/api/lessons/' + encodeURIComponent(lesson.id) + '/captions';
  const percent =
    lesson.checkpoints.length && session && !joining
      ? Math.round((100 * session.completed.length) / lesson.checkpoints.length)
      : 0;
  function seekTime(second: number) {
    if (!lesson || helpAt !== null || !ready) return;
    if (bridge) {
      const target = Math.max(0, Math.min(second, limit || lesson.duration));
      playback.current?.seek(target);
      setElapsed(Math.floor(target));
      return;
    }
    if (!session) return;
    if (gate.current) {
      const end = Math.min(limit, gate.current.at);
      if (second > end) return;
      const target = Math.max(0, second);
      playback.current?.seek(target);
      setElapsed(Math.floor(target));
      return;
    }
    if (finished) {
      reviewClip.current = null;
      setReview(null);
    }
    lastPlayback.current = second;
    if (Math.abs((playback.current?.currentTime() ?? second) - second) > 0.5) {
      playback.current?.seek(second);
    }
    updateTime(second);
  }
  function jumpToNext() {
    if (nextCheckpoint && !active && helpAt === null && ready) openGate(nextCheckpoint);
  }
  const asking = !joining && Boolean(session) && (helpAt !== null || Boolean(active));
  const started = Boolean(session) && !joining;
  const report = showReport && <StudyReport lesson={lesson} session={showReport} onReview={playReview} />;
  const nextLessons = [...kgData.unlocks].sort((a, b) =>
    a.lessonTitle.localeCompare(b.lessonTitle, 'vi', { numeric: true }),
  );
  return (
    <main className="rf-learner">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <Link
          className="rf-back !mb-0 !min-h-11"
          href={lesson.courseId ? `/courses/${encodeURIComponent(lesson.courseId)}` : '/courses'}
        >
          <ArrowLeft size={15} /> {lesson.courseId ? 'Quay lại lộ trình khoá học' : 'Danh mục khoá học'}
        </Link>
        <div className="rf-metadata !mt-0" data-started={started || undefined}>
          <span>
            <Clock3 size={14} />
            {stamp(lesson.duration)}
          </span>
          <span>
            <MapPin size={14} />
            {lesson.checkpoints.length} điểm dừng
          </span>
          {session && !joining && (
            <span>
              <UserRound size={14} /> {session.name}
            </span>
          )}
        </div>
      </div>

      <header className="rf-lesson-heading" data-started={started || undefined}>
        {/* "Big-O" and "k-NN" stay on one line. */}
        <h1>{lesson.title.replace(/(?<=\p{L})-(?=\p{Lu})/gu, '\u2011')}</h1>
        {lesson.description && <p className="rf-subtitle"><MathText text={lesson.description} /></p>}
      </header>

      <div className="rf-study-grid" data-asking={asking || undefined}>
        <div className="rf-study-main">
          {bridge && (
            <section
              className="rf-prereq-return-banner"
              aria-label="Thanh quay lại bài học đang học dở"
              style={{
                padding: '12px 16px',
                borderRadius: 16,
                background: 'linear-gradient(90deg, #0b3b66 0%, #1267d6 100%)',
                color: '#ffffff',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                boxShadow: '0 10px 26px rgba(11, 59, 102, 0.16)',
              }}
            >
              <div style={{ display: 'grid', gap: 2 }}>
                <span
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    color: '#fde047',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Compass size={14} /> Chế độ Vá nhanh Kiến thức nền ({stamp(bridge.clipStart)} –{' '}
                  {stamp(bridge.clipEnd)})
                </span>
                <span style={{ fontSize: '0.88rem' }}>
                  Bạn đang xem trích đoạn nền tảng để giải quyết vướng mắc ở bài{' '}
                  <strong>«{bridge.fromTitle}»</strong>.
                </span>
              </div>
              <div style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => {
                    playback.current?.seek(bridge.clipStart);
                    playback.current?.play();
                  }}
                  style={{
                    border: '1px solid rgba(255,255,255,0.32)',
                    background: 'rgba(255,255,255,0.14)',
                    color: '#ffffff',
                    borderRadius: 999,
                    padding: '7px 12px',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                  }}
                >
                  <RotateCcw size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} /> Phát lại đoạn nền
                </button>
                <Link
                  href={
                    `/learn/${encodeURIComponent(bridge.fromLessonId)}?` +
                    (bridge.returnSessionId ? `session=${encodeURIComponent(bridge.returnSessionId)}&` : '') +
                    `resumeAt=${Math.floor(bridge.returnAt)}`
                  }
                  style={{
                    background: '#f2b705',
                    color: '#0b3b66',
                    borderRadius: 999,
                    padding: '7px 14px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  ↩ Đã nắm rõ · Quay lại mốc {stamp(bridge.returnAt)}
                </Link>
              </div>
            </section>
          )}
          {!revisiting && report}
          <div ref={videoArea} className="rf-player-card">
            {joining ? (
              lesson.video.kind === 'whiteboard' && lesson.whiteboard ? (
                <div style={{ display: 'grid', gap: 0 }}>
                  <div
                    style={{
                      padding: '8px 14px',
                      background: '#eff6ff',
                      borderBottom: '1px solid #dbeafe',
                      color: '#0b3b66',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span>
                      Xem trước {lesson.whiteboard.boards.length} bảng của bài, chưa có câu hỏi
                    </span>
                    <span style={{ fontWeight: 500, color: '#1e40af' }}>
                      Nhập tên để bắt đầu học cùng Fein
                    </span>
                  </div>
                  <WhiteboardStage
                    key={'preview-' + lesson.id + '-' + lesson.video.src}
                    audioSrc={lesson.video.src}
                    script={lesson.whiteboard}
                    stepTimings={lesson.stepTimings}
                    duration={lesson.duration}
                    title={lesson.title}
                  />
                </div>
              ) : (
                <div className="rf-study-cover">
                  <div className="rf-cover-caption">
                    <BookOpen size={16} />{' '}
                    {lesson.id === 'trung-binh-trung-vi' ? 'Thống kê cơ bản' : 'Video bài giảng'}
                  </div>
                  {lesson.id === 'trung-binh-trung-vi' ? (
                    <div
                      className="rf-cover-chart"
                      role="img"
                      aria-label="Biểu đồ số trang sách năm sinh viên đọc: 2, 4, 6, 8, 10"
                    >
                      {[2, 4, 6, 8, 10].map((value) => (
                        <div key={value}>
                          <i style={{ height: value * 7.8 + 9 + '%' }} />
                          <small>{value}</small>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="rf-custom-preview">
                      <Play size={44} strokeWidth={1.5} />
                    </span>
                  )}
                  <div className="rf-cover-character">
                    <FeinAvatar small />
                  </div>
                </div>
              )
            ) : (
              <LessonPlayer
                key={session?.id || 'bridge'}
                ref={playback}
                video={lesson.video}
                whiteboard={lesson.whiteboard}
                stepTimings={lesson.stepTimings}
                lessonDuration={lesson.duration}
                startAt={bookmark.current}
                title={lesson.title}
                captions={captions}
                blocked={helpAt !== null}
                controlsLocked={Boolean(active)}
                feinSketch={activeSketch}
                onDismissSketch={() => setActiveSketch(null)}
                onTime={updateTime}
                onReady={playerReady}
                onEnd={ended}
              />
            )}
            {!joining && (
              <div className="rf-marker-track" aria-label="Mốc trong video">
                <i style={{ width: Math.min(100, (100 * elapsed) / (limit || lesson.duration || 1)) + '%' }} />
                {lesson.checkpoints.map((cp) => (
                  <span
                    key={cp.id}
                    title={stamp(cp.at) + ' · ' + cp.title}
                    style={{ left: Math.min(99.6, (100 * cp.at) / (limit || lesson.duration || 1)) + '%' }}
                  />
                ))}
              </div>
            )}
            <div className="rf-film-footer">
              <span>
                {session && !joining && !review && lesson.checkpoints.length > 0 ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <Play size={13} fill="currentColor" />
                )}{' '}
                {review && !joining
                  ? 'Đang ôn · ' + review.title
                  : session && !joining && lesson.checkpoints.length > 0
                    ? `Đã qua ${session.completed.length}/${lesson.checkpoints.length} điểm dừng`
                    : lesson.video.kind === 'whiteboard'
                      ? 'Bảng trắng tương tác'
                      : 'Video bài giảng'}
              </span>
              <div className="rf-film-actions">
                {lesson.video.kind !== 'whiteboard' && (
                  <strong>
                    {stamp(joining ? 0 : elapsed)} / {stamp(limit || lesson.duration)}
                  </strong>
                )}
                {session && !joining && !finished && !active && helpAt === null && (
                  <GlassButton
                    type="button"
                    size="sm"
                    material="tinted"
                    className="bg-[#0b3b66] text-white max-[720px]:!h-11"
                    icon={<HelpCircle size={14} />}
                    onClick={() => {
                      playback.current?.pause();
                      const now = Math.floor(playback.current?.currentTime() || elapsed);
                      setHelpAt(now);
                    }}
                  >
                    Không hiểu? Hỏi Fein ngay
                  </GlassButton>
                )}
              </div>
            </div>
            {active && !joining && (
              <div className="rf-checkpoint-playback">
                <label>
                  Tua lại trước câu hỏi ({stamp(Math.min(elapsed, limit, active.at))} /{' '}
                  {stamp(Math.min(limit, active.at))})
                  <input
                    type="range"
                    min={0}
                    max={Math.min(limit, active.at)}
                    step="any"
                    disabled={!ready}
                    value={Math.min(elapsed, limit, active.at)}
                    onChange={(event) => seekTime(Number(event.currentTarget.value))}
                  />
                </label>
                <div>
                  <button
                    type="button"
                    className="rf-text-action"
                    disabled={!ready}
                    onClick={() => {
                      if ((playback.current?.currentTime() ?? 0) >= Math.min(limit, active.at) - 0.15)
                        seekTime(active.reviewStart);
                      playback.current?.play();
                    }}
                  >
                    Xem lại đoạn này
                  </button>
                  <button
                    type="button"
                    className="rf-text-action rf-clip-pause"
                    disabled={!ready}
                    onClick={() => playback.current?.pause()}
                  >
                    Tạm dừng
                  </button>
                </div>
              </div>
            )}
          </div>
          {activeSketch && lesson.video.kind !== 'whiteboard' && !joining && (
            <FeinCoDrawBoard sketch={activeSketch} onClose={() => setActiveSketch(null)} compact />
          )}
          {review && showReport && (
            <div className="rf-review-controls">
              <span>
                Ôn tập {stamp(review.reviewStart)} – {stamp(review.at)}
              </span>
              <button className="rf-text-action" onClick={() => playReview(review)}>
                Phát lại đoạn này
              </button>
              <button
                className="rf-text-action"
                onClick={() => {
                  reviewClip.current = null;
                  setReview(null);
                  playback.current?.pause();
                }}
              >
                Thoát xem đoạn
              </button>
            </div>
          )}
          {!joining && (
            <LessonTranscript url={captions} at={elapsed} checkpoints={lesson.checkpoints} seek={seekTime} />
          )}
          {revisiting && report}
          {atEnd && !finished && !joining && (
            <section className="rf-notice" aria-live="polite">
              {pending ? (
                'Đang lập báo cáo cá nhân…'
              ) : (
                <button className="rf-primary" onClick={() => void finish()}>
                  Tạo lại báo cáo
                </button>
              )}
            </section>
          )}
          {error && !joining && (
            <p className="rf-alert" role="alert">
              {error}
            </p>
          )}
        </div>
        <aside className="rf-study-aside">
          {helpAt !== null && session && (
            <FeinHelp
              at={helpAt}
              sessionId={session.id}
              lessonId={lesson.id}
              lessonTitle={lesson.title}
              mode={mode}
              setMode={setInputMode}
              services={services}
              autoMic={autoMic}
              onSketch={(sk) => setActiveSketch(sk)}
              onClose={() => {
                setHelpAt(null);
                setActiveSketch(null);
                showPlayer();
              }}
              onSeekSource={(second) => {
                const target = Math.min(second, nextCheckpoint?.at ?? lesson.duration);
                setHelpAt(null);
                setActiveSketch(null);
                playback.current?.seek(target);
                updateTime(target);
                showPlayer();
                playSoon();
              }}
              onResume={() => {
                setHelpAt(null);
                setActiveSketch(null);
                showPlayer();
                playSoon();
              }}
            />
          )}
          {helpAt === null && active && session && !joining && (
            <CheckpointConversation
              key={active.id}
              autoMic={autoMic}
              setAutoMic={setAutoMic}
              checkpoint={active}
              number={lesson.checkpoints.findIndex((cp) => cp.id === active.id) + 1}
              session={practice ?? session}
              lessonTitle={lesson.title}
              mode={mode}
              setMode={setInputMode}
              services={services}
              onSketch={(sk) => setActiveSketch(sk)}
              onTurn={turn}
              onContinue={resume}
            />
          )}
          {joining && (
            <section className="rf-enroll">
              <div className="rf-enroll-heading">
                <span>
                  <GraduationCap size={23} />
                </span>
                <h2>Vào học cùng Fein</h2>
              </div>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void join();
                }}
              >
                <label htmlFor="rf-name">Tên hoặc biệt danh</label>
                <input
                  id="rf-name"
                  autoComplete="off"
                  maxLength={60}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Tên dùng trong lớp"
                  required
                />
                <label htmlFor="rf-start-mode">Cách trò chuyện</label>
                <select
                  id="rf-start-mode"
                  value={mode}
                  onChange={(event) => setInputMode(event.target.value as InputMode)}
                >
                  {inputChoices.map((choice) => (
                    <option key={choice.mode} value={choice.mode}>
                      {choice.label}
                    </option>
                  ))}
                </select>
                <p className="rf-hint">
                  Giảng viên sẽ thấy tên này cùng phần trao đổi của bạn tại các điểm dừng.
                </p>
                <button type="submit" className="rf-primary" disabled={pending || !name.trim()}>
                  {pending ? 'Đang mở…' : 'Bắt đầu học'} <ArrowRight size={17} />
                </button>
                {newAttempt && (
                  <button
                    type="button"
                    className="rf-text-action"
                    onClick={() => {
                      setNewAttempt(false);
                      setError('');
                    }}
                  >
                    Quay lại lượt học
                  </button>
                )}
                {error && (
                  <p className="rf-alert" role="alert">
                    {error}
                  </p>
                )}
              </form>
            </section>
          )}
          {isBridgeOnly && bridge ? (
            <section className="rf-outline" aria-label="Thông tin chế độ vá kiến thức nền">
              <div className="rf-outline-title">
                <h2>Chế độ Vá Kiến thức nền</h2>
                <span>
                  {stamp(bridge.clipStart)} – {stamp(bridge.clipEnd)}
                </span>
              </div>
              <p className="rf-hint" style={{ marginTop: 4 }}>
                Bạn đang xem nhanh trích đoạn nền tảng mà không bị ngắt quãng bởi điểm dừng kiểm tra của bài này.
              </p>
              <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
                <Link
                  href={
                    `/learn/${encodeURIComponent(bridge.fromLessonId)}?` +
                    (bridge.returnSessionId ? `session=${encodeURIComponent(bridge.returnSessionId)}&` : '') +
                    `resumeAt=${Math.floor(bridge.returnAt)}`
                  }
                  className="rf-primary"
                  style={{
                    textDecoration: 'none',
                    justifyContent: 'center',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  ↩ Đã nắm rõ · Quay lại mốc {stamp(bridge.returnAt)}
                </Link>
                <Link
                  href={`/learn/${encodeURIComponent(lesson.id)}`}
                  className="rf-secondary"
                  style={{
                    textDecoration: 'none',
                    justifyContent: 'center',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  Học trọn vẹn bài nền tảng này →
                </Link>
              </div>
            </section>
          ) : helpAt !== null || Boolean(active) ? (
            <details className="rf-outline">
              <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.9rem', color: 'var(--rf-ink)' }}>
                Lộ trình bài học (
                {!joining && session
                  ? `${session.completed.length}/${lesson.checkpoints.length}`
                  : `${lesson.checkpoints.length} điểm dừng`}
                )
              </summary>
              <CheckpointOutline
                checkpoints={lesson.checkpoints}
                completed={joining ? [] : session?.completed ?? []}
                activeId={active?.id}
              />
            </details>
          ) : (
            <section className="rf-outline">
              <div className="rf-outline-title">
                <h2>Lộ trình bài học</h2>
                {!joining && session && (
                  <span>
                    {session.completed.length} / {lesson.checkpoints.length}
                  </span>
                )}
              </div>
              {!joining && session && (
                <div
                  className="rf-progress"
                  role="progressbar"
                  aria-label="Tiến độ tại các điểm dừng"
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <i style={{ width: percent + '%' }} />
                </div>
              )}
              <CheckpointOutline
                checkpoints={lesson.checkpoints}
                completed={joining ? [] : session?.completed ?? []}
                onReview={ready && !joining ? reviewCheckpoint : undefined}
              />
              {!joining && !finished && !active && nextCheckpoint && (
                <button type="button" disabled={!ready} className="rf-next-marker" onClick={jumpToNext}>
                  <Flag size={15} /> Đến điểm dừng tiếp theo <ArrowRight size={14} />
                </button>
              )}
              {session && !joining && !finished && !active && !nextCheckpoint && !pending && (
                <button
                  type="button"
                  className="rf-next-marker"
                  disabled={!ready}
                  onClick={() => {
                    playback.current?.seek(Math.max(0, (limit || lesson.duration) - 0.2));
                    playback.current?.play();
                  }}
                >
                  <CheckCircle2 size={16} /> Đến cuối bài
                </button>
              )}
              {!lesson.checkpoints.length && <p className="rf-hint">Xem hết video để hoàn thành bài học.</p>}
              {session && !joining && !active && !pending && (
                <button
                  type="button"
                  className="rf-text-action rf-start-over"
                  style={{ marginTop: 10, justifySelf: 'start' }}
                  onClick={() => {
                    playback.current?.pause();
                    setNewAttempt(true);
                    setReady(false);
                    setName('');
                    setError('');
                  }}
                >
                  <RotateCcw size={13} /> Bắt đầu lượt học mới
                </button>
              )}
            </section>
          )}
          {(kgData.prerequisites.length > 0 || kgData.unlocks.length > 0) && (
            <section
              className="rf-outline"
              aria-label="Bài liên quan"
              style={{ marginTop: 14, display: 'grid', gap: 10 }}
            >
              <div className="rf-outline-title">
                <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Compass size={17} color="#1267d6" /> Bài liên quan
                </h2>
              </div>
              {kgData.prerequisites.length > 0 && (
                <div style={{ display: 'grid', gap: 8 }}>
                  <small style={{ fontWeight: 600, color: '#52637a', fontSize: '0.76rem' }}>
                    {session || bridge
                      ? 'Nên nắm trước (bấm để xem nhanh rồi quay lại):'
                      : 'Nên nắm trước bài này:'}
                  </small>
                  {kgData.prerequisites.map((pr) => {
                    const rootFromId = bridge ? bridge.fromLessonId : lesson.id;
                    const rootAt = bridge ? bridge.returnAt : Math.floor(elapsed);
                    const rootSession = bridge ? bridge.returnSessionId : session?.id || '';
                    const rootTitle = bridge ? bridge.fromTitle : lesson.title;
                    const prHref =
                      session || bridge
                        ? `/learn/${encodeURIComponent(pr.lessonId)}` +
                          `?bridgeFrom=${encodeURIComponent(rootFromId)}` +
                          `&bridgeAt=${Math.floor(rootAt)}` +
                          (rootSession ? `&bridgeSession=${encodeURIComponent(rootSession)}` : '') +
                          `&bridgeStart=${Math.floor(pr.startAt)}` +
                          `&bridgeEnd=${Math.ceil(pr.endAt)}` +
                          `&bridgeTitle=${encodeURIComponent(rootTitle)}`
                        : `/learn/${encodeURIComponent(pr.lessonId)}`;
                    return (
                      <Link
                        key={pr.lessonId + '-' + pr.startAt}
                        href={prHref}
                        style={{
                          padding: '9px 11px',
                          borderRadius: 12,
                          background: '#f0f7ff',
                          border: '1px solid rgba(18, 103, 214, 0.2)',
                          textDecoration: 'none',
                          display: 'grid',
                          gap: 2,
                        }}
                      >
                        <span style={{ fontSize: '0.73rem', fontWeight: 700, color: '#1267d6' }}>
                          {pr.concept} ({stamp(pr.startAt)}–{stamp(pr.endAt)})
                        </span>
                        <strong style={{ fontSize: '0.83rem', color: '#0c2340' }}>{pr.lessonTitle}</strong>
                      </Link>
                    );
                  })}
                </div>
              )}
              {kgData.unlocks.length > 0 && (
                <div style={{ display: 'grid', gap: 6 }}>
                  <small style={{ fontWeight: 600, color: '#52637a', fontSize: '0.76rem' }}>
                    Học tiếp:
                  </small>
                  {nextLessons.map((un) => (
                    <Link
                      key={un.lessonId}
                      href={`/learn/${encodeURIComponent(un.lessonId)}`}
                      style={{
                        padding: '8px 11px',
                        borderRadius: 10,
                        background: '#f8fafc',
                        border: '1px solid rgba(11, 59, 102, 0.1)',
                        textDecoration: 'none',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        color: '#0b3b66',
                      }}
                    >
                      → {un.lessonTitle}
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
