'use client';

import {
  acceptedFeinVoiceSelection,
  feinVoiceKey,
  normalizeFeinVoiceId,
  northernDeviceVoice,
} from '@/lib/fein-voices';
import { computeSpeechEndWaitMs } from '@/lib/speech-turn-detector';
import {
  ensureFeinGpuAwake,
  markFeinGpuVerifiedAwake,
  useFeinGpuWakeState,
} from '@/lib/use-fein-gpu-wake';
import sampleAudio from '@/lib/sample-audio.json';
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
  const boundaryTimer = useRef(0);
  const doneSpeaking = useRef<(() => void) | null>(null);
  const [notice, setNotice] = useState('');
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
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
  const meter = useRef<AudioContext | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const preferRecording = useRef(false);
  const preferBrowser = useRef(false);
  const callback = useRef(onWords);
  callback.current = onWords;

  function closeTracks() {
    clearInterval(silenceTimer.current);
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
    window.clearTimeout(boundaryTimer.current);
    const context = outputContext.current;
    outputContext.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    setSpeaking(false);
    setLevel(0);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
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
    if (!('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const update = () =>
      setVoice(northernDeviceVoice(synth.getVoices()) ?? null);
    update();
    synth.addEventListener('voiceschanged', update);
    return () => synth.removeEventListener('voiceschanged', update);
  }, []);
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
  async function speak(text: string, recording?: string, helpTicket?: string) {
    if (mode !== 'voice') return;
    cancel();
    setPhase('idle');
    const sample = recording ?? (sampleAudio as Record<string, string>)[text];
    if (!sample && !services.tts && !voice) return;
    const controller = new AbortController();
    outputRequest.current = controller;
    setSpeaking(true);
    try {
      if (sample || services.tts) {
        const rawStoredVoice = localStorage.getItem(feinVoiceKey);
        const preferredVoice = rawStoredVoice
          ? acceptedFeinVoiceSelection(rawStoredVoice) || normalizeFeinVoiceId(rawStoredVoice)
          : undefined;
        const directSample =
          services.ttsEngine !== 'custom' && !(services.ttsEngine === 'vbee' && preferredVoice)
            ? sample
            : undefined;

        const playPreloadedOrUrl = async (
          source: string | { player: HTMLAudioElement; blobUrl: string },
          revokeAfter: boolean,
        ) => {
          const urlStr = typeof source === 'string' ? source : source.blobUrl;
          if (controller.signal.aborted) {
            if (revokeAfter && urlStr) URL.revokeObjectURL(urlStr);
            return;
          }
          if (audioURL.current) URL.revokeObjectURL(audioURL.current);
          audioURL.current = revokeAfter ? urlStr : '';
          const player = typeof source === 'string' ? new Audio(source) : source.player;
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

        if (directSample) {
          await playPreloadedOrUrl(directSample, false);
        } else {
          if (services.ttsEngine === 'custom') {
            await ensureFeinGpuAwake();
            if (controller.signal.aborted) return;
          }
          // Pipelined Full-Sentence Streaming: synthesize Sentence 1 and pre-decode Sentence 2+ in parallel!
          const clauses = splitIntoStreamingClauses(text);
          const fetchClausePlayer = async (
            clause: string,
          ): Promise<{ player: HTMLAudioElement; blobUrl: string } | null> => {
            const response = await fetch('/api/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId,
                text,
                ...(clauses.length > 1 ? { clause } : {}),
                helpTicket,
                voice: preferredVoice,
                stream: false,
              }),
              signal: controller.signal,
            });
            if (!response.ok) return null;
            if (services.ttsEngine === 'custom') markFeinGpuVerifiedAwake();
            const blob = await response.blob();
            if (!blob.size || controller.signal.aborted) return null;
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

            if (!currentItem) {
              if (idx === 0 && sample && services.ttsEngine !== 'custom') {
                await playPreloadedOrUrl(sample, false);
                break;
              }
              throw new Error();
            }
            await playPreloadedOrUrl(currentItem, true);
          }
        }
      } else if (voice) {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'vi-VN';
        utterance.voice = voice;
        utterance.onboundary = () => {
          if (controller.signal.aborted) return;
          setLevel(7);
          clearTimeout(boundaryTimer.current);
          boundaryTimer.current = window.setTimeout(() => setLevel(1), 105);
        };
        await new Promise<void>((resolve, reject) => {
          doneSpeaking.current = resolve;
          utterance.onend = () => resolve();
          utterance.onerror = event => {
            if (['canceled','interrupted'].includes(event.error)) resolve();
            else reject(new Error());
          };
          window.speechSynthesis.speak(utterance);
        });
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
      let speakingSamples = 0;
      let lastSpeech = 0;
      void context.resume().catch(() => {});
      silenceTimer.current = window.setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        if (Math.sqrt(energy / samples.length) > 0.022) {
          speakingSamples++;
          lastSpeech = performance.now();
        } else if (speakingSamples >= 6 && performance.now() - lastSpeech >= 950) {
          clearInterval(silenceTimer.current);
          stop();
        }
      }, 50);
    } catch {
      /* The recording can still be submitted using the stop button. */
    }
  }

  async function start() {
    if (mode === 'chat' || busy.current || outputRequest.current) return;
    busy.current = true;
    const token = ++generation.current;
    const current = () => generation.current === token;
    // If Sâu Fein's GPU voice model is sleeping, play the 12-15s waking animation first before opening voice/dictation!
    if (services.ttsEngine === 'custom') {
      await ensureFeinGpuAwake();
      if (!current()) {
        busy.current = false;
        return;
      }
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
      if (Factory && (!services.stt || preferBrowser.current) && !preferRecording.current) {
        const recognition = new Factory();
        let latestText = '';
        let pauseCommitTimer = 0;
        let committed = false;
        let failed = false;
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
          const waitMs = computeSpeechEndWaitMs(latestText, lastSegmentIsFinal);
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
      const recorder = new MediaRecorder(stream, format ? { mimeType: format } : undefined);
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
    canRead: Boolean(voice) || services.tts,
    speak,
    start,
    stop,
  };
}
