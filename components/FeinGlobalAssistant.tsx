'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Loader2,
  MessageCircle,
  Mic,
  Radio,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import FeinCaterpillar, { type CaterpillarMood } from './FeinCaterpillar';
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
} from '@/components/liquid-glass/glass-button-group';
import { RoleFlipLockup } from './RoleFlipLogo';
import { LazyMathText } from './LazyMathText';
import { deadline, playClip, unlockVoicePlayer, voicePlayer } from '@/lib/voice-player';
import { feinGreeting } from '@/lib/fein-greeting';
import { DEFAULT_FEIN_VOICE_ID } from '@/lib/fein-voice-profiles';
import { computeSpeechEndWaitMs } from '@/lib/speech-turn-detector';
import {
  ProsodyTurnAnalyzer,
  startMicProsodyMonitor,
  type MicProsodyMonitor,
} from '@/lib/speech-prosody-detector';
import { inferInstantWebActions, type FeinWebAction } from '@/lib/fein-web-agent';
import {
  ensureFeinGpuAwake,
  getFeinGpuWakeSnapshot,
  markFeinGpuVerifiedAwake,
  useFeinGpuWakeState,
} from '@/lib/use-fein-gpu-wake';

interface FeinMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  clauses?: string[];
  ttsTicket?: string;
  links?: Array<{ label: string; href: string }>;
}

type SpeechRecInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: null | (() => void);
  onresult: null | ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void);
  onerror: null | ((ev: { error?: string }) => void);
  onend: null | (() => void);
  start(): void;
  stop(): void;
  abort(): void;
};

type SpokenClip = { url: string; text: string } | null;

async function fetchClip(fullText: string, clause: string, ticket: string, signal: AbortSignal): Promise<SpokenClip> {
  try {
    await ensureFeinGpuAwake();
    const res = await fetch('/api/fein/global/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: fullText, clause, ttsTicket: ticket, voice: DEFAULT_FEIN_VOICE_ID, fast: true }),
      signal: deadline(60_000, signal),
    });
    if (!res.ok) return null;
    markFeinGpuVerifiedAwake();
    const blob = await res.blob();
    return blob.size && !signal.aborted ? { url: URL.createObjectURL(blob), text: clause } : null;
  } catch {
    return null;
  }
}

/** On phones a second microphone stream cuts off the browser's own speech recognition. */
const canMonitorProsody = () => !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

const QUICK_PROMPTS = [
  'Giới thiệu nhanh về RoleFlip!',
  'Giải thích nhanh phương trình ax + b = 0.',
  'Gợi ý phương pháp tự học hiệu quả.',
];

/** The greeting already says that the microphone is off, so this says how to turn it on. */
const MIC_BLOCKED_HINT = 'Muốn nói với Fein: bấm biểu tượng bên trái địa chỉ trang web, rồi cho phép Micro.';

export default function FeinGlobalAssistant() {
  const pathname = usePathname();
  const isLessonRoom = pathname.startsWith('/learn/') || pathname === '/demo';
  // Fein would cover the fields on a narrow screen, and signing in does not need it.
  const isAuthPage = pathname === '/login' || pathname === '/reset-password';

  const { powerState, wakeProgress } = useFeinGpuWakeState();
  const [open, setOpen] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [hasUnreadReply, setHasUnreadReply] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [handsFreeLoop, setHandsFreeLoop] = useState(true);
  const router = useRouter();
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [activeSpokenText, setActiveSpokenText] = useState('');
  const [agentToast, setAgentToast] = useState('');
  const [micHint, setMicHint] = useState('');
  const [micBlocked, setMicBlocked] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<FeinMessage[]>([
    {
      id: 'fein-ready',
      role: 'assistant',
      text: feinGreeting({ listening: false, micBlocked: false }),
      ttsTicket: 'fein-greeting',
    },
  ]);

  const openRef = useRef(false);
  openRef.current = open;
  const showChatRef = useRef(false);
  showChatRef.current = showChat;
  const isTeacherRef = useRef(false);
  const authFetchedRef = useRef(false);
  const prefetchedRoutesRef = useRef(false);

  // Prefetch core pages and check role once when Fein opens so voice navigation feels instantaneous (<20ms)
  useEffect(() => {
    if (!open) return;
    if (!prefetchedRoutesRef.current) {
      prefetchedRoutesRef.current = true;
      for (const r of ['/', '/courses', '/my-reports', '/login', '/teacher', '/teacher/ai-course', '/teacher/voice-studio']) {
        try {
          router.prefetch(r);
        } catch {
          // ignore
        }
      }
    }
    if (!authFetchedRef.current) {
      authFetchedRef.current = true;
      void fetch('/api/auth/me')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { isTeacher?: boolean } | null) => {
          if (d && typeof d.isTeacher === 'boolean') {
            isTeacherRef.current = d.isTeacher;
          }
        })
        .catch(() => {});
    }
  }, [open, router]);
  const handsFreeRef = useRef(true);
  handsFreeRef.current = handsFreeLoop;
  const autoSpeakRef = useRef(true);
  autoSpeakRef.current = autoSpeak;
  const abortSpeakRef = useRef<AbortController | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const thinkingRef = useRef(false);
  thinkingRef.current = thinking;
  const listenIdRef = useRef(0);
  const finishListeningRef = useRef<(() => void) | null>(null);
  const [activeAudioEl, setActiveAudioEl] = useState<HTMLAudioElement | null>(null);
  const recRef = useRef<SpeechRecInstance | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const silenceTimeoutRef = useRef<number | null>(null);
  const prosodyMonitorRef = useRef<MicProsodyMonitor | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const startListeningRef = useRef<() => void>(() => {});
  const pendingListenAfterWakeRef = useRef(false);

  const mood: CaterpillarMood = speaking
    ? 'speaking'
    : powerState === 'waking'
      ? 'waking'
      : listening
        ? 'listening'
        : thinking
          ? 'thinking'
          : powerState === 'sleeping'
            ? 'sleeping'
            : 'idle';

  const fabMood: CaterpillarMood =
    powerState === 'waking' ? 'waking' : powerState === 'sleeping' ? 'sleeping' : 'idle';

  const executeFeinActions = useCallback(
    async (actions?: FeinWebAction[]) => {
      if (!actions || actions.length === 0) return;
      for (const act of actions) {
        if (act.label) {
          setAgentToast(act.label);
          window.setTimeout(() => setAgentToast((cur) => (cur === act.label ? '' : cur)), 2200);
        }
        if (act.type === 'toggle_chat') {
          setShowChat(act.open);
          if (act.open) setHasUnreadReply(false);
        } else if (act.type === 'back') {
          router.back();
          await new Promise((r) => window.setTimeout(r, 200));
        } else if (act.type === 'scroll_top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (act.type === 'scroll_bottom') {
          window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        } else if (act.type === 'navigate') {
          if (pathname !== act.href) {
            router.push(act.href);
            await new Promise((r) => window.setTimeout(r, 220));
          }
        } else if (act.type === 'click' || act.type === 'focus' || act.type === 'scroll') {
          let el: HTMLElement | null = null;
          for (let i = 0; i < 14; i++) {
            el = document.querySelector<HTMLElement>(act.selector);
            if (el) break;
            await new Promise((r) => window.setTimeout(r, 90));
          }
          if (!el) continue;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('sd-fein-target-glow');
          window.setTimeout(() => el?.classList.remove('sd-fein-target-glow'), 1400);
          if (act.type === 'click') {
            el.click();
          } else if (act.type === 'focus') {
            el.focus();
          }
        }
      }
    },
    [pathname, router],
  );

  /** Drops the recording. Nothing said so far is sent. */
  const stopListening = useCallback(() => {
    listenIdRef.current += 1;
    finishListeningRef.current = null;
    if (silenceTimeoutRef.current) {
      window.clearTimeout(silenceTimeoutRef.current);
      silenceTimeoutRef.current = null;
    }
    prosodyMonitorRef.current?.stop();
    prosodyMonitorRef.current = null;
    const r = recRef.current;
    recRef.current = null;
    if (r) {
      try {
        r.onend = null;
        r.abort();
      } catch {
        // ignore
      }
    }
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      try {
        mediaRecRef.current.onstop = null;
        mediaRecRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaRecRef.current = null;
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    setListening(false);
    setLiveTranscript('');
  }, []);

  const stopSpeaking = useCallback(() => {
    abortSpeakRef.current?.abort();
    abortSpeakRef.current = null;
    setActiveAudioEl(null);
    setActiveSpokenText('');
    setSpeaking(false);
  }, []);

  const playClips = useCallback(
    async (ctrl: AbortController, clips: AsyncGenerator<SpokenClip>, resumeMicAfter: boolean) => {
      abortSpeakRef.current = ctrl;
      setSpeaking(true);
      setActiveAudioEl(voicePlayer());
      let heard = false;
      let complete = true;
      for await (const clip of clips) {
        if (ctrl.signal.aborted) break;
        if (clip) setActiveSpokenText(clip.text);
        const played = clip ? await playClip(clip.url, ctrl.signal) : false;
        if (clip) URL.revokeObjectURL(clip.url);
        if (!played) {
          complete = false;
          break;
        }
        heard = true;
      }
      if (abortSpeakRef.current !== ctrl || ctrl.signal.aborted) return;
      stopSpeaking();
      if (!openRef.current) return;
      // Without sound the answer is only in the conversation, so bring that up.
      if (!heard) {
        setShowChat(true);
        setHasUnreadReply(false);
      } else if (complete && resumeMicAfter && handsFreeRef.current) {
        window.setTimeout(() => {
          if (openRef.current && handsFreeRef.current) startListeningRef.current();
        }, 180);
      }
    },
    [stopSpeaking],
  );

  const speakMessage = useCallback(
    async (fullText: string, ttsTicket?: string, preSplitClauses?: string[], autoResumeMicAfter = false) => {
      if (!ttsTicket || !fullText.trim()) return;
      stopSpeaking();
      const ctrl = new AbortController();
      const clauses = preSplitClauses?.length ? preSplitClauses : [fullText.replace(/\s+/g, ' ').trim()];
      async function* clips() {
        let next = fetchClip(fullText, clauses[0], ttsTicket!, ctrl.signal);
        for (let i = 0; i < clauses.length; i++) {
          const clip = await next;
          if (i + 1 < clauses.length) next = fetchClip(fullText, clauses[i + 1], ttsTicket!, ctrl.signal);
          yield clip;
        }
      }
      await playClips(ctrl, clips(), autoResumeMicAfter);
    },
    [playClips, stopSpeaking],
  );

  const sendQuestion = useCallback(
    async (rawQuestion: string, fromVoice = false) => {
      const q = rawQuestion.replace(/\s+/g, ' ').trim();
      if (!q || thinkingRef.current) return;
      thinkingRef.current = true;
      stopListening();
      stopSpeaking();
      setInput('');
      setMicHint('');

      // Instant (<20ms) client-side navigation & UI actions BEFORE waiting for Gemini!
      const instantActions = inferInstantWebActions(q, isTeacherRef.current, pathname);
      const executedKeys = new Set<string>();
      if (instantActions.length > 0) {
        for (const a of instantActions) {
          executedKeys.add(`${a.type}:${'href' in a ? a.href : 'selector' in a ? a.selector : ''}`);
        }
        void executeFeinActions(instantActions);
      }

      const userMsg: FeinMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: q,
      };
      const historyPayload = messages
        .filter((m) => m.id !== 'fein-ready')
        .slice(-4)
        .map((m) => ({ role: m.role, text: m.text }));
      setMessages((prev) => [...prev, userMsg]);
      setThinking(true);

      const botMsgId = `a-${Date.now()}`;
      let botInserted = false;
      const speakCtrl = new AbortController();
      const request = new AbortController();
      requestRef.current = request;

      // The sentences after the first one are known once the whole answer has arrived.
      let resolveFollowUps: (clips: Array<Promise<SpokenClip>>) => void = () => {};
      const followUps = new Promise<Array<Promise<SpokenClip>>>((resolve) => {
        resolveFollowUps = resolve;
      });
      let speechStarted = false;
      const startSpeech = (lead: Promise<SpokenClip>) => {
        if (speechStarted || !autoSpeakRef.current) return;
        speechStarted = true;
        async function* clips() {
          yield await lead;
          for (const clip of await followUps) yield await clip;
        }
        void playClips(speakCtrl, clips(), fromVoice);
      };

      try {
        const res = await fetch('/api/fein/global', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: q,
            pathname,
            voice: DEFAULT_FEIN_VOICE_ID,
            history: historyPayload,
            stream: true,
          }),
          signal: deadline(45_000, request.signal),
        });

        const ct = res.headers.get('content-type') || '';
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || 'Fein đang bận một chút, bạn nói lại giúp mình nhé.');
        }

        if (ct.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let gotDone = false;

          const handleNdjsonLine = (line: string) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            const evt = JSON.parse(trimmed) as {
              type?: 'lead' | 'done' | 'error';
              lead?: string;
              leadTicket?: string;
              reply?: string;
              clauses?: string[];
              actions?: FeinWebAction[];
              suggestedLinks?: Array<{ label: string; href: string }>;
              ttsTicket?: string;
              error?: string;
            };

            if (evt.type === 'error') {
              throw new Error(evt.error || 'Fein đang bận một chút, bạn thử lại nhé.');
            }

            if (evt.type === 'lead' && evt.lead && !botInserted) {
              botInserted = true;
              setThinking(false);
              setMessages((prev) => [
                ...prev,
                {
                  id: botMsgId,
                  role: 'assistant',
                  text: evt.lead!,
                  clauses: [evt.lead!],
                  ttsTicket: evt.leadTicket,
                },
              ]);
              // The first sentence is spoken while the rest is still being written.
              if (autoSpeakRef.current && evt.leadTicket) {
                startSpeech(fetchClip(evt.lead, evt.lead, evt.leadTicket, speakCtrl.signal));
              }
            } else if (evt.type === 'done' && evt.reply) {
              gotDone = true;
              setThinking(false);
              const allClauses =
                evt.clauses && evt.clauses.length > 0 ? evt.clauses : [evt.reply];
              const finalBotMsg: FeinMessage = {
                id: botMsgId,
                role: 'assistant',
                text: evt.reply,
                clauses: allClauses,
                ttsTicket: evt.ttsTicket,
                links: evt.suggestedLinks,
              };
              if (evt.actions && evt.actions.length > 0) {
                const remaining = evt.actions.filter(
                  (a) =>
                    !executedKeys.has(
                      `${a.type}:${'href' in a ? a.href : 'selector' in a ? a.selector : ''}`,
                    ),
                );
                if (remaining.length > 0) {
                  void executeFeinActions(remaining);
                }
              }
              if (botInserted) {
                setMessages((prev) => prev.map((m) => (m.id === botMsgId ? finalBotMsg : m)));
              } else {
                botInserted = true;
                setMessages((prev) => [...prev, finalBotMsg]);
              }
              if (!showChatRef.current) {
                setHasUnreadReply(true);
              }

              const ticket = evt.ttsTicket;
              if (autoSpeakRef.current && ticket) {
                const clip = (clause: string) => fetchClip(evt.reply!, clause, ticket, speakCtrl.signal);
                if (!speechStarted) startSpeech(clip(allClauses[0]));
                resolveFollowUps(allClauses.slice(1).map(clip));
              } else {
                resolveFollowUps([]);
              }
            }
          };

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            let nl = buf.indexOf('\n');
            while (nl >= 0) {
              const line = buf.slice(0, nl);
              buf = buf.slice(nl + 1);
              handleNdjsonLine(line);
              nl = buf.indexOf('\n');
            }
          }
          if (buf.trim()) handleNdjsonLine(buf);
          if (!gotDone) throw new Error('Fein bị ngắt giữa chừng, bạn hỏi lại giúp mình nhé.');
          return;
        }

        // Fallback for non-streaming JSON response
        const data = (await res.json().catch(() => ({}))) as {
          reply?: string;
          clauses?: string[];
          actions?: FeinWebAction[];
          suggestedLinks?: Array<{ label: string; href: string }>;
          ttsTicket?: string;
          error?: string;
        };
        if (!data.reply) {
          throw new Error(data.error || 'Fein đang bận một chút, bạn nói lại giúp mình nhé.');
        }
        if (data.actions && data.actions.length > 0) {
          void executeFeinActions(data.actions);
        }
        const botMsg: FeinMessage = {
          id: botMsgId,
          role: 'assistant',
          text: data.reply,
          clauses: data.clauses,
          ttsTicket: data.ttsTicket,
          links: data.suggestedLinks,
        };
        setMessages((prev) => [...prev, botMsg]);
        setThinking(false);
        if (autoSpeakRef.current) {
          void speakMessage(botMsg.text, botMsg.ttsTicket, botMsg.clauses, fromVoice);
        }
      } catch (err) {
        resolveFollowUps([]);
        speakCtrl.abort();
        setThinking(false);
        // Fein was closed: there is nobody left to tell.
        if (request.signal.aborted) return;
        stopSpeaking();
        const ownMessage = err instanceof Error && !['TypeError', 'SyntaxError', 'TimeoutError'].includes(err.name);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: ownMessage ? err.message : 'Kết nối tạm gián đoạn, bạn thử lại giúp Fein nhé!',
          },
        ]);
        setShowChat(true);
        setHasUnreadReply(false);
      } finally {
        if (requestRef.current === request) {
          requestRef.current = null;
          thinkingRef.current = false;
        }
      }
    },
    [executeFeinActions, messages, pathname, playClips, speakMessage, stopListening, stopSpeaking],
  );

  /** Stops the microphone, the voice and the answer still on its way. */
  const closeFein = useCallback(() => {
    pendingListenAfterWakeRef.current = false;
    requestRef.current?.abort();
    requestRef.current = null;
    thinkingRef.current = false;
    setThinking(false);
    stopListening();
    stopSpeaking();
    setShowChat(false);
    setOpen(false);
    openRef.current = false;
  }, [stopListening, stopSpeaking]);

  // Instant Auto-Start Microphone (850ms smart pause end-of-turn for ultra-fast conversational turnaround!)
  const startListeningImmediate = useCallback(() => {
    stopSpeaking();
    stopListening();
    setMicHint('');

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (SR) {
      try {
        const rec = new SR();
        rec.lang = 'vi-VN';
        rec.continuous = true;
        rec.interimResults = true;
        let latestTranscript = '';
        let submitted = false;
        if (canMonitorProsody()) {
          void startMicProsodyMonitor().then((mon) => {
            if (submitted || recRef.current !== rec) {
              mon.stop();
              return;
            }
            prosodyMonitorRef.current = mon;
          });
        }
        const release = () => {
          prosodyMonitorRef.current?.stop();
          prosodyMonitorRef.current = null;
          finishListeningRef.current = null;
          recRef.current = null;
          setListening(false);
          setLiveTranscript('');
        };

        const finishAndSend = () => {
          if (submitted) return;
          const clean = latestTranscript.replace(/\s+/g, ' ').trim();
          if (!clean) return;
          submitted = true;
          if (silenceTimeoutRef.current) {
            window.clearTimeout(silenceTimeoutRef.current);
            silenceTimeoutRef.current = null;
          }
          try {
            rec.stop();
          } catch {
            // ignore
          }
          release();
          void sendQuestion(clean, true);
        };

        // Fires only once the browser has granted the microphone.
        rec.onstart = () => {
          setMicBlocked(false);
          setListening(true);
        };

        rec.onresult = (ev) => {
          const arr = Array.from(ev.results);
          latestTranscript = arr.map((r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
          setLiveTranscript(latestTranscript);

          if (silenceTimeoutRef.current) window.clearTimeout(silenceTimeoutRef.current);
          // Check ONLY whether the LAST speech segment is finalized (never `arr.some`, which caused mid-sentence cutoffs!)
          // and apply Vietnamese clause-completion detection so natural pauses after "và", "nhưng mà", "thì"... never cut off!
          const lastSegmentIsFinal = arr.length > 0 && arr[arr.length - 1].isFinal;
          const baseWaitMs = computeSpeechEndWaitMs(latestTranscript, lastSegmentIsFinal);
          const waitMs = prosodyMonitorRef.current
            ? prosodyMonitorRef.current.analyzer.adjustWaitMs(baseWaitMs, lastSegmentIsFinal)
            : baseWaitMs;
          silenceTimeoutRef.current = window.setTimeout(finishAndSend, waitMs);
        };

        rec.onerror = (ev) => {
          if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(ev?.error || '')) {
            setMicBlocked(true);
            setMicHint(MIC_BLOCKED_HINT);
            setShowChat(true);
          }
          release();
        };

        rec.onend = () => {
          if (submitted) return;
          if (latestTranscript.trim()) finishAndSend();
          else release();
        };

        recRef.current = rec;
        finishListeningRef.current = () => (latestTranscript.trim() ? finishAndSend() : stopListening());
        rec.start();
        return;
      } catch {
        // Fallback to MediaRecorder + /api/speech below
      }
    }

    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      const listenId = listenIdRef.current;
      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (listenId !== listenIdRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          mediaStreamRef.current = stream;
          const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
          let recorder: MediaRecorder;
          try {
            recorder = new MediaRecorder(
              stream,
              mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 },
            );
          } catch {
            recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          }
          const mr = recorder;
          const chunks: Blob[] = [];
          mr.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };

          // Fast WebAudio RMS silence detector (calibrated ambient floor + 600ms silence -> auto-submit)
          try {
            const ctx = new AudioContext();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            ctx.createMediaStreamSource(stream).connect(analyser);
            const buf = new Float32Array(analyser.fftSize);
            const prosody = new ProsodyTurnAnalyzer();
            let heardSpeechFrames = 0;
            let lastVoiceAt = performance.now();
            let ambientSum = 0;
            let ambientFrames = 0;
            let threshold = 0.022;
            const pollId = window.setInterval(() => {
              if (mr.state === 'inactive') {
                window.clearInterval(pollId);
                void ctx.close().catch(() => {});
                return;
              }
              analyser.getFloatTimeDomainData(buf);
              const now = performance.now();
              const pf = prosody.pushPcmFrame(buf, ctx.sampleRate, now);
              const rms = pf.rms;
              if (ambientFrames < 3) {
                ambientSum += rms;
                ambientFrames++;
                if (ambientFrames === 3) {
                  threshold = Math.max(0.016, Math.min(0.036, (ambientSum / 3) * 2.4));
                }
              }
              if (rms > threshold) {
                heardSpeechFrames++;
                lastVoiceAt = now;
              } else if (heardSpeechFrames >= 4) {
                const requiredSilence = prosody.adjustWaitMs(600, true);
                if (now - lastVoiceAt >= requiredSilence) {
                  window.clearInterval(pollId);
                  void ctx.close().catch(() => {});
                  try {
                    mr.stop();
                  } catch {
                    // ignore
                  }
                }
              }
            }, 45);
          } catch {
            // manual stop still works
          }

          mr.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
            finishListeningRef.current = null;
            setListening(false);
            if (!chunks.length) return;
            setThinking(true);
            const upload = new AbortController();
            requestRef.current = upload;
            try {
              const form = new FormData();
              const ext = mr.mimeType.includes('mp4') ? 'm4a' : 'webm';
              form.append('audio', new Blob(chunks, { type: mr.mimeType }), `fein-ask.${ext}`);
              form.append('terms', 'SoDiTEC, Fein, RoleFlip, Dynamic Programming, Eigenvalue');
              const r = await fetch('/api/speech', {
                method: 'POST',
                body: form,
                signal: deadline(60_000, upload.signal),
              });
              const j = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
              thinkingRef.current = false;
              setThinking(false);
              if (r.ok && j.text?.trim()) {
                void sendQuestion(j.text.trim(), true);
              } else {
                setMicHint(j.error || 'Fein chưa nghe rõ. Bạn nói lại hoặc nhập câu hỏi nhé.');
                setShowChat(true);
              }
            } catch {
              if (upload.signal.aborted) return;
              thinkingRef.current = false;
              setThinking(false);
              setMicHint('Chưa gửi được lời nói. Bạn thử lại hoặc nhập câu hỏi nhé.');
              setShowChat(true);
            }
          };

          mediaRecRef.current = mr;
          finishListeningRef.current = () => {
            if (mr.state !== 'inactive') mr.stop();
          };
          setMicBlocked(false);
          setListening(true);
          mr.start();
        } catch {
          setMicBlocked(true);
          setMicHint(MIC_BLOCKED_HINT);
          setListening(false);
          setShowChat(true);
        }
      })();
    } else {
      setMicBlocked(true);
      setMicHint('Trình duyệt này chưa hỗ trợ micro. Bạn nhập câu hỏi giúp Fein nhé.');
      setShowChat(true);
    }
  }, [sendQuestion, stopListening, stopSpeaking]);

  // Gate microphone while Fein is waking up: show animation and ONLY open mic once Fein is awake.
  const wakeIfNeededAndListen = useCallback(() => {
    stopSpeaking();
    stopListening();
    setMicHint('');

    if (getFeinGpuWakeSnapshot().powerState === 'awake') {
      pendingListenAfterWakeRef.current = false;
      startListeningImmediate();
      return;
    }

    pendingListenAfterWakeRef.current = true;
    setMicHint('🌅 Fein đang thức dậy… chờ xíu rồi hãy nói nhé.');
    void ensureFeinGpuAwake().then(() => {
      if (!pendingListenAfterWakeRef.current || !openRef.current) return;
      pendingListenAfterWakeRef.current = false;
      setMicHint('');
      startListeningImmediate();
    });
  }, [startListeningImmediate, stopListening, stopSpeaking]);

  startListeningRef.current = wakeIfNeededAndListen;

  // Expand Fein companion AND wake/listen immediately (chat bubble stays hidden until user taps it!)
  const activateWormAndListen = useCallback(() => {
    unlockVoicePlayer();
    setOpen(true);
    openRef.current = true;
    wakeIfNeededAndListen();
  }, [wakeIfNeededAndListen]);

  useEffect(() => {
    const onOpenFein = (ev: Event) => {
      const detail = (ev as CustomEvent<{ prompt?: string; showChat?: boolean }>).detail;
      unlockVoicePlayer();
      setOpen(true);
      openRef.current = true;
      if (detail?.showChat) {
        setShowChat(true);
        setHasUnreadReply(false);
      }
      if (detail?.prompt) {
        void sendQuestion(detail.prompt, false);
      } else {
        wakeIfNeededAndListen();
      }
    };
    window.addEventListener('rf-open-fein', onOpenFein);
    return () => window.removeEventListener('rf-open-fein', onOpenFein);
  }, [sendQuestion, wakeIfNeededAndListen]);

  // Close with Escape; press B (when not typing in input) to reset voice recording to 0s & speak again!
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showChatRef.current) {
          setShowChat(false);
          return;
        }
        closeFein();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        unlockVoicePlayer();
        wakeIfNeededAndListen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeFein, open, wakeIfNeededAndListen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, liveTranscript, thinking]);

  // A lesson has its own Fein, and the sign-in form needs the space.
  useEffect(() => {
    if (isLessonRoom || isAuthPage) closeFein();
  }, [closeFein, isAuthPage, isLessonRoom]);

  if (isAuthPage || isLessonRoom) return null;

  const greeting = feinGreeting({ listening, micBlocked });
  const shownMessages = messages.map((m) => (m.id === 'fein-ready' ? { ...m, text: greeting } : m));

  return (
    <>
      {agentToast && (
        <div className="sd-fein-action-toast" role="status" aria-live="polite">
          <span>⚡ Fein:</span>
          <span>{agentToast}</span>
        </div>
      )}
      {/* Compact Floating Fein Caterpillar Launcher Button */}
      {!open && (
        <button
          type="button"
          className="sd-fein-worm-fab"
          onClick={activateWormAndListen}
          aria-label={
            fabMood === 'sleeping'
              ? 'Sâu Fein đang ngủ — ấn vào để gọi Fein thức dậy và trò chuyện'
              : 'Ấn vào Sâu Fein để bật mic trò chuyện ngay'
          }
        >
          <FeinCaterpillar size={58} mood={fabMood} wakeProgress={wakeProgress} />
          <span className="sd-fein-worm-fab-tip">
            {fabMood === 'waking'
              ? 'Fein đang chuẩn bị giọng…'
              : fabMood === 'sleeping'
                ? 'Chạm để trò chuyện với Fein'
                : 'Chạm vào Fein để nói ngay'}
          </span>
        </button>
      )}

      {/* Expanded Floating Fein Companion (NO dark backdrop! Optional Liquid Glass Chat Bubble) */}
      {open && (
        <div className="sd-fein-companion-root">
          {showChat && (
            <aside
              className="sd-fein-liquid-panel"
              role="dialog"
              aria-label="Hội thoại cùng Sâu Fein — RoleFlip"
            >
              {/* Liquid Glass Header */}
              <div className="sd-fein-liquid-header">
                <div style={{ display: 'grid', gap: 4 }}>
                  <RoleFlipLockup height={20} />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="sd-fein-glass-icon-btn"
                    aria-label="Tự động nghe tiếp sau khi Fein nói xong"
                    aria-pressed={handsFreeLoop}
                    title={handsFreeLoop ? 'Đang bật tự động nghe tiếp sau khi Fein nói xong' : 'Chế độ bấm Mic thủ công'}
                    onClick={() => setHandsFreeLoop((v) => !v)}
                    style={
                      handsFreeLoop
                        ? {
                            background: 'rgba(219, 234, 254, 0.78)',
                            color: '#0b3b66',
                            borderColor: 'rgba(59, 130, 246, 0.48)',
                          }
                        : undefined
                    }
                  >
                    <Radio size={14} />
                  </button>
                  <button
                    type="button"
                    className="sd-fein-glass-icon-btn"
                    aria-label="Ẩn khung hội thoại"
                    title="Ẩn khung hội thoại (giữ Fein)"
                    onClick={() => setShowChat(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {/* Liquid Glass Conversation Stream */}
              <div
                ref={scrollRef}
                className="sd-fein-liquid-messages"
              >
                {shownMessages.map((m) => (
                  <div
                    key={m.id}
                    className={m.role === 'user' ? 'sd-fein-bubble-user' : 'sd-fein-bubble-bot'}
                  >
                    <div><LazyMathText text={m.text} /></div>

                    {m.role === 'assistant' && (m.ttsTicket || (m.links && m.links.length > 0)) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        {m.ttsTicket && (
                          <button
                            type="button"
                            onClick={() => void speakMessage(m.text, m.ttsTicket, m.clauses, false)}
                            style={{
                              fontSize: '0.73rem',
                              padding: '4px 10px',
                              borderRadius: 999,
                              border: '1px solid rgba(11, 59, 102, 0.2)',
                              background: 'rgba(255, 255, 255, 0.78)',
                              color: '#0b3b66',
                              fontWeight: 600,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                            }}
                          >
                            <Volume2 size={12} /> Nghe lại
                          </button>
                        )}
                        {m.links?.map((lnk) => (
                          <Link
                            key={lnk.href + lnk.label}
                            href={lnk.href}
                            style={{
                              fontSize: '0.73rem',
                              padding: '4px 10px',
                              borderRadius: 999,
                              background: 'rgba(219, 234, 254, 0.74)',
                              border: '1px solid rgba(37, 99, 235, 0.3)',
                              color: '#0b3b66',
                              fontWeight: 600,
                              textDecoration: 'none',
                            }}
                          >
                            {lnk.label} →
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {listening && (
                  <div
                    className="sd-fein-bubble-user"
                    style={{
                      opacity: 0.92,
                      background: 'linear-gradient(135deg, rgba(11, 59, 102, 0.82) 0%, rgba(2, 132, 199, 0.82) 100%)',
                    }}
                  >
                    {liveTranscript ? `🎙️ ${liveTranscript}…` : '🎙️ Đang nghe bạn nói…'}
                  </div>
                )}

                {thinking && (
                  <div
                    className="sd-fein-bubble-bot"
                    style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#0b3b66', fontWeight: 500 }}
                  >
                    <Loader2 size={14} /> Fein đang trả lời ngay…
                  </div>
                )}

                {micHint && (
                  <div
                    className="sd-fein-bubble-bot"
                    role="alert"
                    style={{ fontSize: '0.8rem', color: '#854d0e', borderColor: 'rgba(245, 158, 11, 0.4)' }}
                  >
                    {micHint}
                  </div>
                )}

                {messages.length <= 1 && !thinking && (
                  <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
                    <span style={{ fontSize: '0.74rem', fontWeight: 600, color: '#334155', paddingLeft: 2 }}>
                      Hoặc chạm hỏi nhanh:
                    </span>
                    <div style={{ display: 'grid', gap: 6 }}>
                      {QUICK_PROMPTS.map((qp) => (
                        <button
                          key={qp}
                          type="button"
                          onClick={() => void sendQuestion(qp, false)}
                          style={{
                            textAlign: 'left',
                            fontSize: '0.78rem',
                            padding: '8px 12px',
                            borderRadius: 14,
                            border: '1px solid rgba(255, 255, 255, 0.86)',
                            background: 'rgba(255, 255, 255, 0.72)',
                            boxShadow: '0 2px 10px rgba(11, 59, 102, 0.05)',
                            color: '#0f172a',
                            fontWeight: 500,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <MessageCircle size={13} style={{ flexShrink: 0, color: '#0b3b66' }} />
                          <span>{qp}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Liquid Glass Text Composer */}
              <form
                className="sd-fein-liquid-composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendQuestion(input, false);
                }}
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={listening ? 'Đang nghe giọng nói của bạn…' : 'Nhập câu hỏi cho Fein…'}
                  aria-label="Câu hỏi cho Fein"
                  maxLength={1200}
                  enterKeyHint="send"
                  style={{
                    border: '1px solid rgba(255, 255, 255, 0.88)',
                    background: 'rgba(255, 255, 255, 0.68)',
                    boxShadow: 'inset 0 1px 3px rgba(15, 23, 42, 0.06)',
                    borderRadius: 999,
                    padding: '9px 15px',
                    fontSize: '1rem',
                    color: '#0f172a',
                    width: '100%',
                  }}
                />
                <button
                  type="submit"
                  disabled={!input.trim() || thinking}
                  aria-label="Gửi tin nhắn cho Fein"
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: '50%',
                    border: '1px solid rgba(255,255,255,0.45)',
                    background: input.trim()
                      ? 'linear-gradient(135deg, #003366 0%, #0284c7 100%)'
                      : 'rgba(148, 163, 184, 0.45)',
                    color: '#ffffff',
                    boxShadow: input.trim() ? '0 6px 16px rgba(11, 59, 102, 0.24)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: input.trim() ? 'pointer' : 'default',
                  }}
                >
                  <Send size={14} />
                </button>
              </form>
            </aside>
          )}

          {/* Always-Mounted Expanded Fein Companion (stays uninterrupted when toggling chat!) */}
          <div className="sd-fein-companion-dock" role="region" aria-label="Trợ lý giọng nói Sâu Fein">
            <button
              type="button"
              className="sd-fein-companion-actor"
              onClick={() => {
                unlockVoicePlayer();
                if (powerState === 'waking') return;
                if (listening) finishListeningRef.current?.();
                else wakeIfNeededAndListen();
              }}
              aria-label={
                listening
                  ? 'Fein đang nghe — chạm khi bạn nói xong'
                  : 'Chạm vào Fein để bật micro nói chuyện'
              }
            >
              {(mood === 'speaking' || mood === 'listening' || mood === 'waking') && (
                <span
                  className={`sd-fein-companion-halo ${mood === 'waking' ? 'is-sunrise' : mood === 'listening' ? 'is-listening' : ''}`}
                  aria-hidden="true"
                />
              )}
              <FeinCaterpillar
                size={172}
                mood={mood}
                audioElement={activeAudioEl}
                spokenText={activeSpokenText}
                wakeProgress={wakeProgress}
              />
            </button>

            <span className={`sd-fein-chat-stage-pill is-${mood}`} role="status" aria-live="polite">
              {listening && liveTranscript
                ? `🎙️ ${liveTranscript.slice(-42)}`
                : mood === 'waking'
                  ? `🌅 Fein đang thức dậy… ${wakeProgress > 0 ? `${Math.min(99, Math.round(wakeProgress))}%` : ''}`.trim()
                  : mood === 'speaking'
                    ? '🔊 Fein đang nói…'
                    : mood === 'listening'
                      ? '🎙️ Fein đang nghe bạn…'
                      : mood === 'thinking'
                        ? '💭 Fein đang suy nghĩ…'
                        : micBlocked
                          ? 'Micro đang tắt · hãy nhập câu hỏi'
                          : 'Chạm Fein để nói'}
            </span>

            {/* Unified WebGL2 Liquid Glass Companion Toolbar */}
            <GlassButtonGroup aria-label="Điều khiển Sâu Fein" size="md" material="clear" tint={0.85}>
              <GlassButtonGroupItem
                disabled={powerState === 'waking'}
                onClick={() => {
                  unlockVoicePlayer();
                  if (powerState === 'waking') return;
                  if (listening) {
                    pendingListenAfterWakeRef.current = false;
                    finishListeningRef.current?.();
                  } else {
                    wakeIfNeededAndListen();
                  }
                }}
                aria-label={
                  powerState === 'waking'
                    ? 'Fein đang thức dậy, vui lòng chờ'
                    : listening
                      ? 'Nói xong, gửi cho Fein'
                      : 'Bật micro nói chuyện với Fein'
                }
                className={listening ? 'text-rose-600' : 'text-[#0b3b66]'}
              >
                {listening ? <Square fill="currentColor" /> : <Mic />}
              </GlassButtonGroupItem>

              <GlassButtonGroupSeparator />

              <GlassButtonGroupItem
                onClick={() => {
                  setShowChat((v) => !v);
                  setHasUnreadReply(false);
                }}
                aria-expanded={showChat}
                aria-label={showChat ? 'Ẩn hội thoại' : 'Hiện hội thoại'}
                className={`sd-fein-ctrl-pill-item ${showChat ? 'text-[#1267d6]' : 'text-[#0b3b66]'}`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <MessageCircle />
                  <span className="text-[13px] font-semibold">{showChat ? 'Ẩn chat' : 'Hội thoại'}</span>
                  {!showChat && hasUnreadReply && <i className="sd-fein-unread-dot" aria-hidden="true" />}
                </span>
              </GlassButtonGroupItem>

              <GlassButtonGroupSeparator />

              <GlassButtonGroupItem
                aria-label={autoSpeak ? 'Tắt tiếng Fein' : 'Bật tiếng Fein'}
                onClick={() => {
                  if (autoSpeak) stopSpeaking();
                  setAutoSpeak((v) => !v);
                }}
                className="text-[#0b3b66]"
              >
                {autoSpeak ? <Volume2 /> : <VolumeX />}
              </GlassButtonGroupItem>

              <GlassButtonGroupItem
                aria-label="Thu gọn Fein"
                onClick={closeFein}
                className="text-[#0b3b66]"
              >
                <X />
              </GlassButtonGroupItem>
            </GlassButtonGroup>
          </div>
        </div>
      )}
    </>
  );
}
