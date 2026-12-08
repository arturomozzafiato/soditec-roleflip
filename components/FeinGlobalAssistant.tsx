'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
import FeinCaterpillar, { FeinLiveStage, type CaterpillarMood } from './FeinCaterpillar';
import { SoDiTECxRoleFlipBrand } from './RoleFlipLogo';
import {
  DEFAULT_FEIN_VOICE_ID,
  FEIN_VOICE_PROFILES,
  normalizeFeinVoiceId,
  type FeinVoiceId,
} from '@/lib/fein-voice-profiles';
import { feinVoiceKey } from '@/lib/fein-voices';
import { computeSpeechEndWaitMs } from '@/lib/speech-turn-detector';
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
  'Giới thiệu nhanh về SoDiTEC × RoleFlip!',
  'Giải thích nhanh phương trình ax + b = 0.',
  'Gợi ý phương pháp tự học hiệu quả.',
];

export default function FeinGlobalAssistant() {
  const pathname = usePathname();
  const isLessonRoom = pathname.startsWith('/learn/');

  const { powerState, wakeProgress } = useFeinGpuWakeState();
  const [open, setOpen] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [handsFreeLoop, setHandsFreeLoop] = useState(true);
  const [feinVoiceId, setFeinVoiceId] = useState<FeinVoiceId>(DEFAULT_FEIN_VOICE_ID);
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [micHint, setMicHint] = useState('');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<FeinMessage[]>([
    {
      id: 'fein-ready',
      role: 'assistant',
      text: 'Chào bạn! Fein đang nghe đây — hãy nói trực tiếp điều bạn muốn tìm hiểu nhé.',
      ttsTicket: 'fein-greeting',
    },
  ]);

  const openRef = useRef(false);
  openRef.current = open;
  const handsFreeRef = useRef(true);
  handsFreeRef.current = handsFreeLoop;
  const autoSpeakRef = useRef(true);
  autoSpeakRef.current = autoSpeak;
  const voiceIdRef = useRef<FeinVoiceId>(DEFAULT_FEIN_VOICE_ID);
  voiceIdRef.current = feinVoiceId;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(feinVoiceKey);
      if (saved) setFeinVoiceId(normalizeFeinVoiceId(saved));
    } catch {
      // ignore storage restrictions
    }
    const onVoiceSync = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (next) setFeinVoiceId(normalizeFeinVoiceId(next));
    };
    window.addEventListener('rf-voice-change', onVoiceSync);
    return () => window.removeEventListener('rf-voice-change', onVoiceSync);
  }, []);

  const changeFeinVoice = useCallback((nextRaw: string) => {
    const next = normalizeFeinVoiceId(nextRaw);
    setFeinVoiceId(next);
    voiceIdRef.current = next;
    try {
      localStorage.setItem(feinVoiceKey, next);
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent('rf-voice-change', { detail: next }));
  }, []);

  const abortSpeakRef = useRef<AbortController | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [activeAudioEl, setActiveAudioEl] = useState<HTMLAudioElement | null>(null);
  const recRef = useRef<SpeechRecInstance | null>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const silenceTimeoutRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const startListeningRef = useRef<() => void>(() => {});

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
              voice: voiceIdRef.current,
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
      let resolveFollowUpPlayers: (players: Array<Promise<HTMLAudioElement | null>>) => void = () => {};
      const followUpPlayersReady = new Promise<Array<Promise<HTMLAudioElement | null>>>((r) => {
        resolveFollowUpPlayers = r;
      });

      if (autoSpeakRef.current && getFeinGpuWakeSnapshot().powerState !== 'awake') {
        await ensureFeinGpuAwake();
      }

      const fetchPreloadedPlayer = async (
        fullTextForTicket: string,
        clauseText: string,
        ticket: string,
      ): Promise<HTMLAudioElement | null> => {
        try {
          const r = await fetch('/api/fein/global/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: fullTextForTicket,
              clause: clauseText,
              ttsTicket: ticket,
              voice: voiceIdRef.current,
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
          return player;
        } catch {
          return null;
        }
      };

      const playSingleElement = (player: HTMLAudioElement) =>
        new Promise<void>((resolve) => {
          if (speakCtrl.signal.aborted) {
            resolve();
            return;
          }
          audioElRef.current = player;
          setActiveAudioEl(player);
          player.onended = () => resolve();
          player.onerror = () => resolve();
          void player.play().catch(() => resolve());
        });

      let audioRunnerStarted = false;
      const startStreamingAudioRunner = (leadPlayerPromise: Promise<HTMLAudioElement | null>) => {
        if (audioRunnerStarted || !autoSpeakRef.current) return;
        audioRunnerStarted = true;
        abortSpeakRef.current = speakCtrl;
        setSpeaking(true);

        void (async () => {
          let completedCleanly = false;
          try {
            const leadPlayer = await leadPlayerPromise;
            if (!speakCtrl.signal.aborted && leadPlayer) {
              await playSingleElement(leadPlayer);
            }
            const restPromises = await followUpPlayersReady;
            for (const p of restPromises) {
              if (speakCtrl.signal.aborted) break;
              const nextPlayer = await p;
              if (!speakCtrl.signal.aborted && nextPlayer) {
                await playSingleElement(nextPlayer);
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
            voice: voiceIdRef.current,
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
              if (botInserted) {
                setMessages((prev) => prev.map((m) => (m.id === botMsgId ? finalBotMsg : m)));
              } else {
                botInserted = true;
                setMessages((prev) => [...prev, finalBotMsg]);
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
          suggestedLinks?: Array<{ label: string; href: string }>;
          ttsTicket?: string;
          error?: string;
        };
        if (!data.reply) {
          throw new Error(data.error || 'Fein đang bận một chút, bạn nói lại giúp mình nhé.');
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

        rec.onstart = () => {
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
          const waitMs = computeSpeechEndWaitMs(latestTranscript, lastSegmentIsFinal);
          silenceTimeoutRef.current = window.setTimeout(finishAndSend, waitMs);
        };

        rec.onerror = (ev) => {
          if (ev?.error === 'not-allowed') {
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
        setListening(true);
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
          const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          const chunks: Blob[] = [];
          mr.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };

          // Fast WebAudio RMS silence detector (1.05s silence after speech -> auto-submit)
          try {
            const ctx = new AudioContext();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            ctx.createMediaStreamSource(stream).connect(analyser);
            const buf = new Float32Array(analyser.fftSize);
            let heardSpeechFrames = 0;
            let lastVoiceAt = performance.now();
            const pollId = window.setInterval(() => {
              if (mr.state === 'inactive') {
                window.clearInterval(pollId);
                void ctx.close().catch(() => {});
                return;
              }
              analyser.getFloatTimeDomainData(buf);
              let sq = 0;
              for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
              if (Math.sqrt(sq / buf.length) > 0.022) {
                heardSpeechFrames++;
                lastVoiceAt = performance.now();
              } else if (heardSpeechFrames >= 6 && performance.now() - lastVoiceAt >= 950) {
                window.clearInterval(pollId);
                void ctx.close().catch(() => {});
                try {
                  mr.stop();
                } catch {
                  // ignore
                }
              }
            }, 50);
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
          setListening(true);
          mr.start();
        } catch {
          setMicHint('Hãy cấp quyền Micro để trò chuyện trực tiếp bằng giọng nói cùng Sâu Fein.');
          setListening(false);
        }
      })();
    }
  }, [sendQuestion, stopListening, stopSpeaking]);

  // Wake Sâu Fein if sleeping (~12-15s animation synchronized with L4 GPU cold boot), then open mic immediately!
  const wakeIfNeededAndListen = useCallback(() => {
    stopSpeaking();
    stopListening();
    setMicHint('');
    if (getFeinGpuWakeSnapshot().powerState === 'awake') {
      // Fast synchronous mic activation when Fein is already awake!
      startListeningImmediate();
      // Background re-verify if idle > 3.5 min
      void ensureFeinGpuAwake();
      return;
    }
    void (async () => {
      await ensureFeinGpuAwake();
      if (openRef.current) {
        startListeningImmediate();
      }
    })();
  }, [startListeningImmediate, stopListening, stopSpeaking]);

  startListeningRef.current = wakeIfNeededAndListen;

  // Open Fein dock AND wake Fein (if sleeping) or start listening immediately (if awake)!
  const activateWormAndListen = useCallback(() => {
    unlockBrowserAudio();
    setOpen(true);
    openRef.current = true;
    wakeIfNeededAndListen();
  }, [unlockBrowserAudio, wakeIfNeededAndListen]);

  useEffect(() => {
    const onOpenFein = (ev: Event) => {
      const detail = (ev as CustomEvent<{ prompt?: string }>).detail;
      unlockBrowserAudio();
      setOpen(true);
      openRef.current = true;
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

  return (
    <>
      {/* Enlarged Official 3D Ocean-Blue Fein Caterpillar — Signature Breakthrough Launcher */}
      {!open && (
        <button
          type="button"
          className="sd-fein-worm-fab"
          style={
            isLessonRoom
              ? {
                  right: 'auto',
                  left: 18,
                  bottom: 18,
                  width: 78,
                  height: 78,
                }
              : undefined
          }
          onClick={activateWormAndListen}
          aria-label={
            fabMood === 'sleeping'
              ? 'Sâu Fein đang ngủ — ấn vào để gọi Fein thức dậy và trò chuyện'
              : 'Ấn vào Sâu Fein để bật mic trò chuyện ngay'
          }
        >
          <FeinCaterpillar
            size={isLessonRoom ? 68 : 86}
            mood={fabMood}
            wakeProgress={wakeProgress}
          />
          {!isLessonRoom && (
            <span className="sd-fein-worm-fab-tip">
              {fabMood === 'waking'
                ? '🌅 Sâu Fein đang thức dậy…'
                : fabMood === 'sleeping'
                  ? '💤 Fein đang ngủ · Chạm để gọi dậy'
                  : '🎙️ Chạm vào Fein để nói ngay'}
            </span>
          )}
        </button>
      )}

      {/* Apple Liquid Glass Right-Side Chat Dock ONLY (Main Webpage stays 100% crisp & unblurred!) */}
      {open && (
        <aside
          className="sd-fein-liquid-panel"
          role="dialog"
          aria-label="Trò chuyện giọng nói cùng Sâu Fein — SoDiTEC × RoleFlip"
        >
          {/* Clean Co-Brand Header (Fein himself sits large right above the text box!) */}
          <div className="sd-fein-liquid-header">
            <div style={{ display: 'grid', gap: 4 }}>
              <SoDiTECxRoleFlipBrand height={20} compact />
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <select
                  aria-label="Chọn giọng nói của Fein"
                  value={feinVoiceId}
                  onChange={(e) => changeFeinVoice(e.target.value)}
                  style={{
                    fontSize: '0.73rem',
                    fontWeight: 600,
                    color: '#0b3b66',
                    background: 'rgba(255, 255, 255, 0.85)',
                    border: '1px solid rgba(37, 99, 235, 0.28)',
                    borderRadius: 999,
                    padding: '2px 9px',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                >
                  {FEIN_VOICE_PROFILES.map((vp) => (
                    <option key={vp.id} value={vp.id}>
                      🎙️ {vp.pickerLabel}
                    </option>
                  ))}
                </select>
              </div>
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
                          background: 'rgba(219, 234, 254, 0.85)',
                          color: '#0b3b66',
                          borderColor: 'rgba(59, 130, 246, 0.5)',
                        }
                      : undefined
                  }
                >
                  <Radio size={15} />
                </button>
                <button
                  type="button"
                  className="sd-fein-glass-icon-btn"
                  title={autoSpeak ? 'Đang bật giọng nói Fein' : 'Đang tắt tiếng Fein'}
                  onClick={() => {
                    if (autoSpeak) stopSpeaking();
                    setAutoSpeak((v) => !v);
                  }}
                  style={
                    autoSpeak
                      ? {
                          background: 'rgba(219, 234, 254, 0.85)',
                          color: '#0b3b66',
                          borderColor: 'rgba(59, 130, 246, 0.5)',
                        }
                      : undefined
                  }
                >
                  {autoSpeak ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
                <button
                  type="button"
                  className="sd-fein-glass-icon-btn"
                  aria-label="Đóng cửa sổ Fein"
                  onClick={() => {
                    stopListening();
                    stopSpeaking();
                    setOpen(false);
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Liquid Glass Conversation Stream */}
            <div
              ref={scrollRef}
              style={{
                padding: '16px 16px',
                overflowY: 'auto',
                display: 'grid',
                alignContent: 'start',
                gap: 11,
              }}
            >
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={m.role === 'user' ? 'sd-fein-bubble-user' : 'sd-fein-bubble-bot'}
                >
                  <div>{m.text}</div>

                  {m.role === 'assistant' && (m.ttsTicket || (m.links && m.links.length > 0)) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {m.ttsTicket && (
                        <button
                          type="button"
                          onClick={() => void speakMessage(m.text, m.ttsTicket, m.clauses, false)}
                          style={{
                            fontSize: '0.74rem',
                            padding: '4px 10px',
                            borderRadius: 999,
                            border: '1px solid rgba(11, 59, 102, 0.22)',
                            background: 'rgba(255, 255, 255, 0.86)',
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
                          onClick={() => {
                            stopListening();
                            stopSpeaking();
                            setOpen(false);
                          }}
                          style={{
                            fontSize: '0.74rem',
                            padding: '4px 10px',
                            borderRadius: 999,
                            background: 'rgba(219, 234, 254, 0.82)',
                            border: '1px solid rgba(37, 99, 235, 0.35)',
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

              {/* Real-time live speech transcript bubble while user is talking! */}
              {listening && (
                <div
                  className="sd-fein-bubble-user"
                  style={{
                    opacity: 0.92,
                    background: 'linear-gradient(135deg, rgba(11, 59, 102, 0.78) 0%, rgba(2, 132, 199, 0.78) 100%)',
                  }}
                >
                  {liveTranscript
                    ? `🎙️ ${liveTranscript}…`
                    : '🎙️ Đang nghe bạn nói…'}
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
                  <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#475569', paddingLeft: 2 }}>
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
                          fontSize: '0.79rem',
                          padding: '8px 12px',
                          borderRadius: 14,
                          border: '1px solid rgba(255, 255, 255, 0.9)',
                          background: 'rgba(255, 255, 255, 0.65)',
                          backdropFilter: 'blur(12px)',
                          boxShadow: '0 2px 10px rgba(11, 59, 102, 0.05)',
                          color: '#0f172a',
                          fontWeight: 500,
                          cursor: 'pointer',
                        }}
                      >
                        <MessageCircle size={12} style={{ marginRight: 6, verticalAlign: 'middle', color: '#0b3b66' }} />
                        {qp}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Largest Centerpiece Fein Stage — Immediately Above the Text Input Box! */}
            <FeinLiveStage
              mood={mood}
              audioElement={activeAudioEl}
              size={164}
              wakeProgress={wakeProgress}
              onPressFein={() => {
                unlockBrowserAudio();
                if (powerState === 'waking') return;
                if (listening) stopListening();
                else wakeIfNeededAndListen();
              }}
            />

            {/* Bottom Liquid Glass Voice + Text Bar */}
            <form
              className="sd-fein-liquid-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(input, false);
              }}
            >
              <button
                type="button"
                disabled={powerState === 'waking'}
                onClick={() => {
                  unlockBrowserAudio();
                  if (listening) stopListening();
                  else wakeIfNeededAndListen();
                }}
                title={
                  powerState === 'waking'
                    ? 'Sâu Fein đang thức dậy…'
                    : listening
                      ? 'Dừng nghe'
                      : 'Bật Mic nói chuyện với Sâu Fein'
                }
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: '50%',
                  border: '1px solid rgba(255,255,255,0.9)',
                  background: listening ? '#e11d48' : 'linear-gradient(135deg, #0b3b66 0%, #0284c7 100%)',
                  color: '#ffffff',
                  boxShadow: listening
                    ? '0 0 0 4px rgba(225, 29, 72, 0.22)'
                    : '0 6px 16px rgba(11, 59, 102, 0.25)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                {listening ? <Square size={15} fill="currentColor" /> : <Mic size={17} />}
              </button>

              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  powerState === 'waking'
                    ? 'Sâu Fein đang thức dậy…'
                    : listening
                      ? 'Đang nghe…'
                      : 'Nhập tin nhắn…'
                }
                style={{
                  border: '1px solid rgba(255, 255, 255, 0.92)',
                  background: 'rgba(255, 255, 255, 0.78)',
                  backdropFilter: 'blur(12px)',
                  boxShadow: 'inset 0 1px 3px rgba(15, 23, 42, 0.06)',
                  borderRadius: 999,
                  padding: '9px 15px',
                  fontSize: '0.87rem',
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
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  border: '1px solid rgba(255,255,255,0.4)',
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
                <Send size={15} />
              </button>
            </form>
          </aside>
      )}
    </>
  );
}
