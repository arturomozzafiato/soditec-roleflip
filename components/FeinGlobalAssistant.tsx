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
import { MathText } from './MathText';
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

// Tiny 40ms silent WAV data URI to unlock browser HTMLAudioElement autoplay right inside the click gesture!
const SILENT_UNLOCK_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const QUICK_PROMPTS = [
  'Giới thiệu nhanh về RoleFlip!',
  'Giải thích nhanh phương trình ax + b = 0.',
  'Gợi ý phương pháp tự học hiệu quả.',
];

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
  const audioElRef = useRef<HTMLAudioElement | null>(null);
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

  const unlockBrowserAudio = useCallback(() => {
    try {
      const a = new Audio(SILENT_UNLOCK_WAV);
      a.volume = 0.01;
      void a.play().then(() => a.pause()).catch(() => {});
    } catch {
      // ignore
    }
  }, []);

  const stopListening = useCallback(() => {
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
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    setActiveAudioEl(null);
    setActiveSpokenText('');
    setSpeaking(false);
  }, []);

  const speakMessage = useCallback(
    async (fullText: string, ttsTicket?: string, preSplitClauses?: string[], autoResumeMicAfter = false) => {
      if (!ttsTicket || !fullText.trim()) return;
      stopSpeaking();
      const ctrl = new AbortController();
      abortSpeakRef.current = ctrl;
      setSpeaking(true);

      const createdUrls: string[] = [];
      let completedCleanly = false;
      try {
        const clauses =
          preSplitClauses && preSplitClauses.length > 0
            ? preSplitClauses
            : [fullText.replace(/\s+/g, ' ').trim()];

        const fetchClausePlayer = async (clause: string): Promise<HTMLAudioElement | null> => {
          await ensureFeinGpuAwake();
          const res = await fetch('/api/fein/global/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: fullText,
              clause,
              ttsTicket,
              voice: DEFAULT_FEIN_VOICE_ID,
              fast: true,
            }),
            signal: ctrl.signal,
          });
          if (!res.ok) return null;
          markFeinGpuVerifiedAwake();
          const blob = await res.blob();
          if (!blob.size || ctrl.signal.aborted) return null;
          const u = URL.createObjectURL(blob);
          createdUrls.push(u);
          // Pre-decode MP3 headers & PCM frames in advance so Sentence 2 starts gaplessly (< 8ms)!
          const player = new Audio(u);
          player.preload = 'auto';
          try {
            player.load();
          } catch {
            // ignore
          }
          return player;
        };

        let nextP: Promise<HTMLAudioElement | null> | null = clauses[0]
          ? fetchClausePlayer(clauses[0])
          : null;
        for (let i = 0; i < clauses.length; i++) {
          const player = await nextP;
          if (ctrl.signal.aborted || !player) break;
          nextP = i + 1 < clauses.length ? fetchClausePlayer(clauses[i + 1]) : null;
          await new Promise<void>((resolve) => {
            audioElRef.current = player;
            setActiveSpokenText(clauses[i]);
            setActiveAudioEl(player);
            player.onended = () => resolve();
            player.onerror = () => resolve();
            void player.play().catch(() => resolve());
          });
          if (i === clauses.length - 1 && !ctrl.signal.aborted) {
            completedCleanly = true;
          }
        }
      } catch {
        // aborted
      } finally {
        for (const u of createdUrls) URL.revokeObjectURL(u);
        if (abortSpeakRef.current === ctrl) {
          setSpeaking(false);
          setActiveAudioEl(null);
          setActiveSpokenText('');
          abortSpeakRef.current = null;
          if (completedCleanly && autoResumeMicAfter && openRef.current && handsFreeRef.current) {
            window.setTimeout(() => {
              if (openRef.current && handsFreeRef.current) {
                startListeningRef.current();
              }
            }, 140);
          }
        }
      }
    },
    [stopSpeaking],
  );

  const sendQuestion = useCallback(
    async (rawQuestion: string, fromVoice = false) => {
      const q = rawQuestion.replace(/\s+/g, ' ').trim();
      if (!q || thinking) return;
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
      const createdAudioUrls: string[] = [];

      // Promise resolved once Line 2 (`done`) delivers any follow-up sentence players
      let resolveFollowUpPlayers: (
        players: Array<Promise<{ player: HTMLAudioElement; text: string } | null>>,
      ) => void = () => {};
      const followUpPlayersReady = new Promise<
        Array<Promise<{ player: HTMLAudioElement; text: string } | null>>
      >((r) => {
        resolveFollowUpPlayers = r;
      });

      const wakeP =
        autoSpeakRef.current && getFeinGpuWakeSnapshot().powerState !== 'awake'
          ? ensureFeinGpuAwake()
          : Promise.resolve(true);

      const fetchPreloadedPlayer = async (
        fullTextForTicket: string,
        clauseText: string,
        ticket: string,
      ): Promise<{ player: HTMLAudioElement; text: string } | null> => {
        try {
          await wakeP;
          const r = await fetch('/api/fein/global/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: fullTextForTicket,
              clause: clauseText,
              ttsTicket: ticket,
              voice: DEFAULT_FEIN_VOICE_ID,
              fast: true,
            }),
            signal: speakCtrl.signal,
          });
          if (!r.ok) return null;
          markFeinGpuVerifiedAwake();
          const blob = await r.blob();
          if (!blob.size || speakCtrl.signal.aborted) return null;
          const u = URL.createObjectURL(blob);
          createdAudioUrls.push(u);
          const player = new Audio(u);
          player.preload = 'auto';
          try {
            player.load();
          } catch {
            // ignore
          }
          return { player, text: clauseText };
        } catch {
          return null;
        }
      };

      const playSingleElement = (item: { player: HTMLAudioElement; text: string }) =>
        new Promise<void>((resolve) => {
          if (speakCtrl.signal.aborted) {
            resolve();
            return;
          }
          audioElRef.current = item.player;
          setActiveSpokenText(item.text);
          setActiveAudioEl(item.player);
          item.player.onended = () => resolve();
          item.player.onerror = () => resolve();
          void item.player.play().catch(() => resolve());
        });

      let audioRunnerStarted = false;
      const startStreamingAudioRunner = (
        leadPlayerPromise: Promise<{ player: HTMLAudioElement; text: string } | null>,
      ) => {
        if (audioRunnerStarted || !autoSpeakRef.current) return;
        audioRunnerStarted = true;
        abortSpeakRef.current = speakCtrl;
        setSpeaking(true);

        void (async () => {
          let completedCleanly = false;
          try {
            const leadItem = await leadPlayerPromise;
            if (!speakCtrl.signal.aborted && leadItem) {
              await playSingleElement(leadItem);
            }
            const restPromises = await followUpPlayersReady;
            for (const p of restPromises) {
              if (speakCtrl.signal.aborted) break;
              const nextItem = await p;
              if (!speakCtrl.signal.aborted && nextItem) {
                await playSingleElement(nextItem);
              }
            }
            if (!speakCtrl.signal.aborted) {
              completedCleanly = true;
            }
          } finally {
            for (const u of createdAudioUrls) URL.revokeObjectURL(u);
            if (abortSpeakRef.current === speakCtrl) {
              setSpeaking(false);
              setActiveAudioEl(null);
              setActiveSpokenText('');
              abortSpeakRef.current = null;
              if (completedCleanly && fromVoice && openRef.current && handsFreeRef.current) {
                window.setTimeout(() => {
                  if (openRef.current && handsFreeRef.current) {
                    startListeningRef.current();
                  }
                }, 180);
              }
            }
          }
        })();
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
        });

        const ct = res.headers.get('content-type') || '';
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          resolveFollowUpPlayers([]);
          throw new Error(errData.error || 'Fein đang bận một chút, bạn nói lại giúp mình nhé.');
        }

        if (ct.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let gotDone = false;
          let streamedLeadText = '';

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
              streamedLeadText = evt.lead;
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
              if (autoSpeakRef.current && evt.leadTicket) {
                // Immediately fetch & play Sentence 1 (`lead`) while Sentence 2 is still generating!
                const leadP = fetchPreloadedPlayer(evt.lead, evt.lead, evt.leadTicket);
                startStreamingAudioRunner(leadP);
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

              if (autoSpeakRef.current && evt.ttsTicket) {
                if (!audioRunnerStarted) {
                  const firstP = fetchPreloadedPlayer(evt.reply, allClauses[0], evt.ttsTicket);
                  const restPs = allClauses
                    .slice(1)
                    .map((c) => fetchPreloadedPlayer(evt.reply!, c, evt.ttsTicket!));
                  resolveFollowUpPlayers(restPs);
                  startStreamingAudioRunner(firstP);
                } else {
                  const tailClauses =
                    streamedLeadText && allClauses[0] === streamedLeadText
                      ? allClauses.slice(1)
                      : allClauses.slice(1);
                  const restPs = tailClauses.map((c) =>
                    fetchPreloadedPlayer(evt.reply!, c, evt.ttsTicket!),
                  );
                  resolveFollowUpPlayers(restPs);
                }
              } else {
                resolveFollowUpPlayers([]);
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
          if (!gotDone) resolveFollowUpPlayers([]);
          return;
        }

        // Fallback for non-streaming JSON response
        resolveFollowUpPlayers([]);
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
        resolveFollowUpPlayers([]);
        speakCtrl.abort();
        setThinking(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            text: err instanceof Error ? err.message : 'Kết nối tạm gián đoạn, bạn thử lại giúp Fein nhé!',
          },
        ]);
      }
    },
    [messages, pathname, speakMessage, stopListening, stopSpeaking, thinking],
  );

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
        void startMicProsodyMonitor().then((mon) => {
          if (submitted || recRef.current !== rec) {
            mon.stop();
            return;
          }
          prosodyMonitorRef.current = mon;
        });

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
          recRef.current = null;
          setListening(false);
          setLiveTranscript('');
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
            setMicHint('Hãy cấp quyền Micro cho trình duyệt để Sâu Fein nghe bạn nói tự động nhé.');
          }
          setListening(false);
          setLiveTranscript('');
          recRef.current = null;
        };

        rec.onend = () => {
          if (!submitted && latestTranscript.trim()) {
            finishAndSend();
          } else {
            setListening(false);
            setLiveTranscript('');
            recRef.current = null;
          }
        };

        recRef.current = rec;
        rec.start();
        return;
      } catch {
        // Fallback to MediaRecorder + /api/speech below
      }
    }

    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
            setListening(false);
            if (!chunks.length) return;
            setThinking(true);
            try {
              const form = new FormData();
              const ext = mr.mimeType.includes('mp4') ? 'm4a' : 'webm';
              form.append('audio', new Blob(chunks, { type: mr.mimeType }), `fein-ask.${ext}`);
              form.append('terms', 'SoDiTEC, Fein, RoleFlip, Dynamic Programming, Eigenvalue');
              const r = await fetch('/api/speech', { method: 'POST', body: form });
              const j = (await r.json().catch(() => ({}))) as { text?: string };
              setThinking(false);
              if (r.ok && j.text?.trim()) {
                void sendQuestion(j.text.trim(), true);
              }
            } catch {
              setThinking(false);
            }
          };

          mediaRecRef.current = mr;
          setMicBlocked(false);
          setListening(true);
          mr.start();
        } catch {
          setMicBlocked(true);
          setMicHint('Hãy cấp quyền Micro để trò chuyện trực tiếp bằng giọng nói cùng Sâu Fein.');
          setListening(false);
        }
      })();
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
    unlockBrowserAudio();
    setOpen(true);
    openRef.current = true;
    wakeIfNeededAndListen();
  }, [unlockBrowserAudio, wakeIfNeededAndListen]);

  useEffect(() => {
    const onOpenFein = (ev: Event) => {
      const detail = (ev as CustomEvent<{ prompt?: string; showChat?: boolean }>).detail;
      unlockBrowserAudio();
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
  }, [sendQuestion, unlockBrowserAudio, wakeIfNeededAndListen]);

  // Close with Escape; press B (when not typing in input) to reset voice recording to 0s & speak again!
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showChatRef.current) {
          setShowChat(false);
          return;
        }
        pendingListenAfterWakeRef.current = false;
        stopListening();
        stopSpeaking();
        setOpen(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key.toLowerCase() === 'b') {
        e.preventDefault();
        unlockBrowserAudio();
        wakeIfNeededAndListen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stopListening, stopSpeaking, unlockBrowserAudio, wakeIfNeededAndListen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, liveTranscript, thinking]);

  // Collapse Fein silently in a lesson room (only the corner badge stays) and on sign-in pages (nothing stays).
  useEffect(() => {
    if (!isLessonRoom && !isAuthPage) return;
    pendingListenAfterWakeRef.current = false;
    stopListening();
    stopSpeaking();
    setShowChat(false);
    setOpen(false);
  }, [isAuthPage, isLessonRoom, stopListening, stopSpeaking]);

  if (isAuthPage) return null;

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
      {/* Compact Floating Fein Caterpillar Launcher Button (ultra-mini on lesson pages) */}
      {!open && (
        <button
          type="button"
          className={isLessonRoom ? 'sd-fein-worm-fab is-mini' : 'sd-fein-worm-fab'}
          onClick={activateWormAndListen}
          aria-label={
            fabMood === 'sleeping'
              ? 'Sâu Fein đang ngủ — ấn vào để gọi Fein thức dậy và trò chuyện'
              : 'Ấn vào Sâu Fein để bật mic trò chuyện ngay'
          }
        >
          <FeinCaterpillar
            size={isLessonRoom ? 28 : 58}
            mood={fabMood}
            wakeProgress={wakeProgress}
          />
          {!isLessonRoom && (
            <span className="sd-fein-worm-fab-tip">
              {fabMood === 'waking'
                ? 'Fein đang chuẩn bị giọng…'
                : fabMood === 'sleeping'
                  ? 'Chạm để trò chuyện với Fein'
                  : 'Chạm vào Fein để nói ngay'}
            </span>
          )}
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
                    <div><MathText text={m.text} /></div>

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
                    style={{ fontSize: '0.8rem', color: '#b45309', borderColor: 'rgba(245, 158, 11, 0.4)' }}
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
                  style={{
                    border: '1px solid rgba(255, 255, 255, 0.88)',
                    background: 'rgba(255, 255, 255, 0.68)',
                    boxShadow: 'inset 0 1px 3px rgba(15, 23, 42, 0.06)',
                    borderRadius: 999,
                    padding: '9px 15px',
                    fontSize: '0.86rem',
                    color: '#0f172a',
                    outline: 'none',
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
                unlockBrowserAudio();
                if (powerState === 'waking') return;
                if (listening) stopListening();
                else wakeIfNeededAndListen();
              }}
              aria-label={
                listening
                  ? 'Fein đang nghe — chạm để dừng micro'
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
            <GlassButtonGroup aria-label="Điều khiển Sâu Fein" size="md" material="clear">
              <GlassButtonGroupItem
                disabled={powerState === 'waking'}
                onClick={() => {
                  unlockBrowserAudio();
                  if (powerState === 'waking') return;
                  if (listening) {
                    pendingListenAfterWakeRef.current = false;
                    stopListening();
                  } else {
                    wakeIfNeededAndListen();
                  }
                }}
                aria-label={
                  powerState === 'waking'
                    ? 'Fein đang thức dậy, vui lòng chờ'
                    : listening
                      ? 'Dừng nghe'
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
                onClick={() => {
                  pendingListenAfterWakeRef.current = false;
                  stopListening();
                  stopSpeaking();
                  setShowChat(false);
                  setOpen(false);
                }}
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
