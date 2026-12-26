'use client';

import { computeSpeechEndWaitMs } from '@/lib/speech-turn-detector';
import {
  ProsodyTurnAnalyzer,
  startMicProsodyMonitor,
  type MicProsodyMonitor,
} from '@/lib/speech-prosody-detector';
import {
  ensureFeinGpuAwake,
  getFeinGpuWakeSnapshot,
  markFeinGpuVerifiedAwake,
  useFeinGpuWakeState,
} from '@/lib/use-fein-gpu-wake';
import { useEffect, useRef, useState } from 'react';
import { startVBeeStream } from './vbee-stream';

export type InputMode = 'voice' | 'dictation' | 'chat';
type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: null | (() => void);
  onresult: null | ((event: { results: ArrayLike<RecognitionResult> }) => void);
  onerror: null | ((event: { error: string }) => void);
  onend: null | (() => void);
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionFactory = new () => Recognition;
type SpeechWindow = Window & {
  SpeechRecognition?: RecognitionFactory;
  webkitSpeechRecognition?: RecognitionFactory;
};
type MicPhase = 'idle' | 'requesting' | 'listening' | 'transcribing';

export type AudioServices = {
  tts: boolean;
  stt: boolean;
  sttEngine?: string | null;
  ttsEngine?: 'vbee' | 'custom' | null;
};

export function pingTtsWarmup() {
  if (typeof window === 'undefined') return;
  void ensureFeinGpuAwake();
}

function splitIntoStreamingClauses(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const raw = clean
    .split(/(?<=[.!?…;])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (raw.length <= 1) return [clean];
  // Keep even short 5-8 word opening sentences separate so Sentence 1 speaks immediately!
  const merged: string[] = [];
  for (const part of raw) {
    if (merged.length > 0 && merged[merged.length - 1].split(/\s+/).length < 3) {
      merged[merged.length - 1] += ' ' + part;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

export function useSpeech(
  mode: InputMode,
  onWords: (words: string) => void,
  sessionId: string,
  services: AudioServices,
  terms: string,
) {
  const gpuWake = useFeinGpuWakeState();
  const [phase, setPhase] = useState<MicPhase>('idle');
  const [heard, setHeard] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [activeAudio, setActiveAudio] = useState<HTMLAudioElement | null>(null);
  const outputContext = useRef<AudioContext | null>(null);
  const outputFrame = useRef(0);
  const doneSpeaking = useRef<(() => void) | null>(null);
  const [notice, setNotice] = useState('');
  const active = useRef<Recognition | MediaRecorder | null>(null);
  const tracks = useRef<MediaStream | null>(null);
  const liveInput = useRef<{ stop(): void } | null>(null);
  const liveRequest = useRef<AbortController | null>(null);
  const upload = useRef<AbortController | null>(null);
  const outputRequest = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const audioURL = useRef('');
  const timer = useRef<number | undefined>(undefined);
  const silenceTimer = useRef<number | undefined>(undefined);
  const prosodyMonitor = useRef<MicProsodyMonitor | null>(null);
  const meter = useRef<AudioContext | null>(null);
  const ttsBlobCache = useRef<Map<string, Blob>>(new Map());
  const generation = useRef(0);
  const busy = useRef(false);
  const preferRecording = useRef(false);
  const preferBrowser = useRef(false);
  const callback = useRef(onWords);
  callback.current = onWords;

  function closeTracks() {
    clearInterval(silenceTimer.current);
    prosodyMonitor.current?.stop();
    prosodyMonitor.current = null;
    if (meter.current && meter.current.state !== 'closed') void meter.current.close().catch(() => {});
    meter.current = null;
    tracks.current?.getTracks().forEach((track) => track.stop());
    tracks.current = null;
  }
  function silence() {
    const done = doneSpeaking.current;
    doneSpeaking.current = null;
    done?.();
    cancelAnimationFrame(outputFrame.current);
    const context = outputContext.current;
    outputContext.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    setSpeaking(false);
    setLevel(0);
    outputRequest.current?.abort();
    outputRequest.current = null;
    audio.current?.pause();
    audio.current = null;
    setActiveAudio(null);
    if (audioURL.current) URL.revokeObjectURL(audioURL.current);
    audioURL.current = '';
  }
  function cancel() {
    generation.current += 1;
    liveRequest.current?.abort();
    liveRequest.current = null;
    liveInput.current = null;
    window.clearTimeout(timer.current);
    upload.current?.abort();
    upload.current = null;
    const input = active.current;
    active.current = null;
    if (input && 'abort' in input) input.abort();
    else if (input && input.state !== 'inactive') input.stop();
    closeTracks();
    busy.current = false;
    silence();
  }

  useEffect(() => {
    setPhase('idle');
    setNotice('');
    setHeard('');
    return cancel;
  }, [mode]);

  function animateOutput(player: HTMLAudioElement) {
    if (typeof AudioContext === 'undefined') return;
    try {
      const context = new AudioContext();
      outputContext.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaElementSource(player).connect(analyser);
      analyser.connect(context.destination);
      void context.resume().catch(() => {});
      const data = new Uint8Array(analyser.fftSize);
      let previous = 0, lastFrame = 0;
      const tick = (now: number) => {
        if (outputContext.current !== context) return;
        if (now - lastFrame >= 50) {
          analyser.getByteTimeDomainData(data);
          let energy = 0;
          for (const value of data) energy += ((value - 128) / 128) ** 2;
          previous = previous * 0.35 + Math.min(12, Math.sqrt(energy / data.length) * 54) * 0.65;
          setLevel(Math.round(previous));
          lastFrame = now;
        }
        outputFrame.current = requestAnimationFrame(tick);
      };
      outputFrame.current = requestAnimationFrame(tick);
    } catch { /* Native media playback remains available. */ }
  }
  async function speak(text: string, helpTicket?: string, skipFirstClause = false) {
    if (mode !== 'voice') return;
    cancel();
    setPhase('idle');
    if (services.ttsEngine !== 'custom') return;
    const controller = new AbortController();
    outputRequest.current = controller;
    setSpeaking(true);
    try {
      const playPreloaded = async ({ player, blobUrl }: { player: HTMLAudioElement; blobUrl: string }) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        if (audioURL.current) URL.revokeObjectURL(audioURL.current);
        audioURL.current = blobUrl;
        audio.current = player;
        setActiveAudio(player);
        setLevel(8);
        await new Promise<void>((resolve, reject) => {
          doneSpeaking.current = resolve;
          player.onended = () => resolve();
          player.onerror = () => reject(new Error());
          void player.play().catch(reject);
        });
      };

      await ensureFeinGpuAwake();
      if (controller.signal.aborted) return;
      // Pipelined Full-Sentence Streaming: synthesize Sentence 1 and pre-decode Sentence 2+ in parallel!
      const allClauses = splitIntoStreamingClauses(text);
      const clauses = skipFirstClause && allClauses.length > 1 ? allClauses.slice(1) : allClauses;
      const fetchClausePlayer = async (
        clause: string,
      ): Promise<{ player: HTMLAudioElement; blobUrl: string } | null> => {
        const cKey = `linh|${clause}`;
        let blob = ttsBlobCache.current.get(cKey) || null;
        if (!blob) {
          const response = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId,
              text,
              ...(allClauses.length > 1 ? { clause } : {}),
              helpTicket,
              stream: false,
            }),
            signal: controller.signal,
          });
          if (!response.ok) return null;
          markFeinGpuVerifiedAwake();
          blob = await response.blob();
          if (!blob.size || controller.signal.aborted) return null;
          if (ttsBlobCache.current.size >= 36) {
            const oldest = ttsBlobCache.current.keys().next().value;
            if (oldest) ttsBlobCache.current.delete(oldest);
          }
          ttsBlobCache.current.set(cKey, blob);
        }
        const blobUrl = URL.createObjectURL(blob);
        const player = new Audio(blobUrl);
        player.preload = 'auto';
        try {
          player.load();
        } catch {
          // ignore
        }
        return { player, blobUrl };
      };

      let nextPromise: Promise<{ player: HTMLAudioElement; blobUrl: string } | null> | null = clauses[0]
        ? fetchClausePlayer(clauses[0])
        : null;

      for (let idx = 0; idx < clauses.length; idx++) {
        const currentItem = await nextPromise;
        if (controller.signal.aborted) {
          if (currentItem) URL.revokeObjectURL(currentItem.blobUrl);
          return;
        }
        nextPromise = idx + 1 < clauses.length ? fetchClausePlayer(clauses[idx + 1]) : null;

        if (!currentItem) throw new Error();
        await playPreloaded(currentItem);
      }
    } catch {
      if (!controller.signal.aborted) setNotice('Chưa phát được giọng đọc. Bạn có thể đọc lời Fein hoặc nhấn Nghe lại.');
    } finally {
      if (outputRequest.current === controller) silence();
    }
  }
  function stop() {
    liveInput.current?.stop();
    const input = active.current;
    if (input && ('abort' in input || input.state !== 'inactive')) input.stop();
  }

  function stopAfterSilence(stream: MediaStream) {
    // Keep the stop button available on devices where audio analysis or automatic
    // end-of-speech detection is unavailable (for example in a noisy classroom).
    if (typeof AudioContext === 'undefined') return;
    try {
      const context = new AudioContext();
      meter.current = context;
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const prosody = new ProsodyTurnAnalyzer();
      let speakingSamples = 0;
      let lastSpeech = 0;
      let ambientSum = 0;
      let ambientFrames = 0;
      let threshold = 0.022;
      void context.resume().catch(() => {});
      silenceTimer.current = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        const now = performance.now();
        const pf = prosody.pushPcmFrame(samples, context.sampleRate, now);
        const rms = pf.rms;
        if (ambientFrames < 3) {
          ambientSum += rms;
          ambientFrames++;
          if (ambientFrames === 3) {
            threshold = Math.max(0.016, Math.min(0.036, (ambientSum / 3) * 2.4));
          }
        }
        if (rms > threshold) {
          speakingSamples++;
          lastSpeech = now;
        } else if (speakingSamples >= 4) {
          const requiredSilenceMs = prosody.adjustWaitMs(600, true);
          if (now - lastSpeech >= requiredSilenceMs) {
            clearInterval(silenceTimer.current);
            stop();
          }
        }
      }, 45);
    } catch {
      /* The recording can still be submitted using the stop button. */
    }
  }

  async function start() {
    if (mode === 'chat' || busy.current || outputRequest.current) return;
    busy.current = true;
    const token = ++generation.current;
    const current = () => generation.current === token;
    // Gate microphone until Fein's GPU voice engine is awake (show waking state, do NOT capture voice yet)
    if (services.ttsEngine === 'custom' && getFeinGpuWakeSnapshot().powerState !== 'awake') {
      setNotice('🌅 Sâu Fein đang thức dậy, vui lòng chờ giây lát trước khi nói…');
      await ensureFeinGpuAwake();
      if (!current()) {
        busy.current = false;
        return;
      }
      setNotice('');
    } else if (services.ttsEngine === 'custom') {
      void ensureFeinGpuAwake();
    }
    const done = () => {
      if (!current()) return;
      clearTimeout(timer.current);
      active.current = null;
      busy.current = false;
      setPhase('idle');
      setHeard('');
    };
    const deliver = (words: string) => {
      if (!current()) return;
      done();
      const trimmed = words.trim();
      const isSilenceHallucination =
        /^[\s.,!?"'()[\]-]*(vỗ tay|tiếng vỗ tay|tiếng nhạc|âm nhạc|cảm ơn các bạn đã xem|cảm ơn các bạn đã theo dõi|hãy đăng ký kênh|subtitles by.*|thank you for watching)[\s.,!?"'()[\]-]*$/i.test(
          trimmed,
        );
      if (trimmed && !isSilenceHallucination) callback.current(trimmed);
      else setNotice('Fein chưa nghe rõ. Bạn có thể nói lại hoặc nhập câu trả lời.');
    };
    setHeard('');
    setNotice('');
    setPhase('requesting');
    try {
      if (services.sttEngine === 'vbee') {
        const controller = new AbortController();
        liveRequest.current = controller;
        const release = () => {
          controller.abort();
          liveRequest.current = null;
          liveInput.current = null;
        };
        const stream = await startVBeeStream(sessionId, {
            onReady() { if (current()) setPhase('listening'); },
          onInterim(text) {
            if (current() && !controller.signal.aborted) setHeard(text);
          },
          onSpeechStart() {
            if (current() && !controller.signal.aborted) silence();
          },
          onFinal(text) {
            if (!current() || controller.signal.aborted) return;
            release();
            deliver(text);
          },
          onError(message) {
            if (!current() || controller.signal.aborted) return;
            release();
            done();
            setNotice(message + ' Bạn có thể chuyển sang nhập chữ.');
          },
        }, controller.signal);
        if (!current() || controller.signal.aborted) { stream.stop(); return; }
        liveInput.current = stream;
        timer.current = window.setTimeout(stop, 80000);
        return;
      }
      const host = window as SpeechWindow;
      const Factory = host.SpeechRecognition || host.webkitSpeechRecognition;
      if (Factory && !preferRecording.current) {
        const recognition = new Factory();
        let latestText = '';
        let pauseCommitTimer = 0;
        let committed = false;
        let failed = false;
        // Start passive pitch & energy contour monitor so monotone hesitation hums ("ờờờ...") extend wait automatically
        void startMicProsodyMonitor().then((mon) => {
          if (!current() || committed || failed) {
            mon.stop();
            return;
          }
          prosodyMonitor.current = mon;
        });
        active.current = recognition;
        recognition.lang = 'vi-VN';
        recognition.continuous = true;
        recognition.interimResults = true;
        const commitNow = () => {
          if (committed || failed || !current()) return;
          window.clearTimeout(pauseCommitTimer);
          const clean = latestText.replace(/\s+/g, ' ').trim();
          if (!clean) return;
          committed = true;
          try {
            recognition.stop();
          } catch {
            // ignore
          }
          deliver(clean);
        };
        recognition.onstart = () => {
          if (current()) setPhase('listening');
        };
        recognition.onresult = (event) => {
          if (!current()) return;
          const results = Array.from(event.results);
          latestText = results
            .map((item) => item[0].transcript)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          setHeard(latestText);
          window.clearTimeout(pauseCommitTimer);
          // CRITICAL: Check ONLY whether the LAST segment is finalized (never `results.some`!),
          // plus semantic Vietnamese incomplete-clause protection so mid-sentence pauses never cut off!
          const lastSegmentIsFinal = results.length > 0 && results[results.length - 1].isFinal;
          const baseWaitMs = computeSpeechEndWaitMs(latestText, lastSegmentIsFinal);
          const waitMs = prosodyMonitor.current
            ? prosodyMonitor.current.analyzer.adjustWaitMs(baseWaitMs, lastSegmentIsFinal)
            : baseWaitMs;
          pauseCommitTimer = window.setTimeout(commitNow, waitMs);
        };
        recognition.onerror = (event) => {
          if (!current()) return;
          window.clearTimeout(pauseCommitTimer);
          failed = true;
          if (
            event.error === 'network' ||
            event.error === 'language-not-supported' ||
            event.error === 'service-not-allowed'
          ) {
            preferRecording.current = true;
            setNotice(
              'Nhận dạng giọng nói của trình duyệt chưa hoạt động. Bạn có thể nhập câu trả lời.',
            );
          } else if (event.error === 'not-allowed') {
            setNotice(
              'Mic chưa được cấp quyền. Bạn có thể cho phép trình duyệt dùng mic hoặc chuyển sang Chat.',
            );
          } else {
            setNotice('Fein chưa nhận được lời nói. Hãy thử lại hoặc nhập câu trả lời.');
          }
          done();
        };
        recognition.onend = () => {
          window.clearTimeout(pauseCommitTimer);
          if (!failed && !committed) {
            committed = true;
            deliver(latestText);
          }
        };
        recognition.start();
        timer.current = window.setTimeout(stop, 60000);
        return;
      }
      if (!services.stt)
        throw new Error(
          'Thiết bị chưa có dịch vụ nhận dạng tiếng Việt khả dụng. Bạn có thể nhập câu trả lời.',
        );
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Trình duyệt này chưa hỗ trợ thu âm. Bạn có thể chuyển sang Chat.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!current()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      tracks.current = stream;
      const format = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(
          stream,
          format ? { mimeType: format, audioBitsPerSecond: 24000 } : { audioBitsPerSecond: 24000 },
        );
      } catch {
        recorder = new MediaRecorder(stream, format ? { mimeType: format } : undefined);
      }
      const chunks: Blob[] = [];
      active.current = recorder;
      recorder.ondataavailable = (event) => {
        if (current() && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        if (!current()) return;
        closeTracks();
        clearTimeout(timer.current);
        active.current = null;
        setPhase('transcribing');
        const controller = new AbortController();
        upload.current = controller;
        timer.current = window.setTimeout(() => controller.abort(), 105000);
        try {
          const form = new FormData();
          const extension = recorder.mimeType.includes('mp4')
            ? 'm4a'
            : recorder.mimeType.includes('ogg')
              ? 'ogg'
              : 'webm';
          form.append('audio', new Blob(chunks, { type: recorder.mimeType }), 'loi-noi.' + extension);
          form.append('terms', terms.slice(0, 300));
          chunks.length = 0;
          const response = await fetch('/api/speech', {
            method: 'POST',
            body: form,
            signal: controller.signal,
          });
          const result = await response.json();
          if (!response.ok || typeof result.text !== 'string')
            throw new Error(result.error || 'Dịch vụ nhận dạng chưa sẵn sàng.');
          deliver(result.text);
        } catch (error) {
          if (!current()) return;
          if (Factory) preferBrowser.current = true;
          done();
          const reason =
            error instanceof Error && error.name !== 'AbortError'
              ? error.message
              : 'Nhận dạng mất quá nhiều thời gian.';
          setNotice(reason + ' Bạn có thể nhập câu trả lời.');
        } finally {
          if (current()) upload.current = null;
        }
      };
      recorder.onerror = () => {
        if (!current()) return;
        cancel();
        setPhase('idle');
        setNotice('Thu âm bị gián đoạn. Hãy thử lại hoặc chuyển sang Chat.');
      };
      recorder.start();
      stopAfterSilence(stream);
      setPhase('listening');
      timer.current = window.setTimeout(stop, 60000);
    } catch (error) {
      if (!current()) return;
      closeTracks();
      liveRequest.current?.abort();
      liveRequest.current = null;
      liveInput.current = null;
      done();
      setNotice(
        error instanceof Error && error.name === 'NotAllowedError'
          ? 'Mic chưa được cấp quyền. Hãy bật quyền mic hoặc chuyển sang Chat.'
          : error instanceof Error
            ? error.message
            : 'Không mở được mic.',
      );
    }
  }
  async function prefetch(text: string) {
    if (services.ttsEngine !== 'custom' || !sessionId || !text.trim()) return;
    const clauses = splitIntoStreamingClauses(text);
    const first = clauses[0];
    if (!first) return;
    const cKey = `linh|${first}`;
    if (ttsBlobCache.current.has(cKey)) return;
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          text,
          ...(clauses.length > 1 ? { clause: first } : {}),
          stream: false,
        }),
      });
      if (!response.ok) return;
      const blob = await response.blob();
      if (blob.size) {
        if (ttsBlobCache.current.size >= 36) {
          const oldest = ttsBlobCache.current.keys().next().value;
          if (oldest) ttsBlobCache.current.delete(oldest);
        }
        ttsBlobCache.current.set(cKey, blob);
      }
    } catch {
      // prefetch is best-effort
    }
  }
  return {
    phase,
    heard,
    notice,
    speaking,
    level,
    activeAudio,
    sleeping: gpuWake.powerState === 'sleeping',
    waking: gpuWake.powerState === 'waking',
    wakeProgress: gpuWake.wakeProgress,
    canRead: services.ttsEngine === 'custom',
    speak,
    prefetch,
    start,
    stop,
  };
}
