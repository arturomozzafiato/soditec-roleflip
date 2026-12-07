'use client';

import { useEffect, useRef, useState } from 'react';

export type CaterpillarMood = 'idle' | 'speaking' | 'listening' | 'thinking';

type VisemeKey = 'rest' | 'mbp' | 'fv' | 'tdnl' | 'sz' | 'chtr' | 'a' | 'e' | 'i' | 'o' | 'u' | 'uo';

const FALLBACK_SPEECH_SEQUENCE: Array<[VisemeKey, number]> = [
  ['mbp', 9],
  ['a', 9],
  ['i', 7],
  ['tdnl', 7],
  ['e', 8],
  ['o', 9],
  ['u', 7],
  ['fv', 7],
  ['a', 11],
  ['sz', 7],
  ['uo', 8],
  ['chtr', 7],
  ['rest', 2],
];

interface AudioAnalyserBundle {
  ctx: AudioContext;
  analyser: AnalyserNode;
  timeData: Float32Array<ArrayBuffer>;
  bins: Uint8Array<ArrayBuffer>;
}

const elementAnalyserMap = new WeakMap<HTMLAudioElement, AudioAnalyserBundle>();

function getOrAttachAnalyser(el: HTMLAudioElement): AudioAnalyserBundle | null {
  if (typeof window === 'undefined') return null;
  const existing = elementAnalyserMap.get(el);
  if (existing) {
    if (existing.ctx.state === 'suspended') {
      void existing.ctx.resume().catch(() => {});
    }
    return existing;
  }
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    const ctx = new AC();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.42;
    const src = ctx.createMediaElementSource(el);
    src.connect(analyser);
    analyser.connect(ctx.destination);
    void ctx.resume().catch(() => {});
    const bundle: AudioAnalyserBundle = {
      ctx,
      analyser,
      timeData: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
      bins: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
    };
    elementAnalyserMap.set(el, bundle);
    return bundle;
  } catch {
    return null;
  }
}

function smoothstep(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function mouthSpritePath(key: VisemeKey, level: number): string {
  const l = Math.max(1, Math.min(12, Math.round(level)));
  return `/fein-avatar/mouths/${key}-${String(l).padStart(2, '0')}.png`;
}

let spritesPreloaded = false;
function preloadCoreMouthSprites() {
  if (spritesPreloaded || typeof window === 'undefined') return;
  spritesPreloaded = true;
  const keys: VisemeKey[] = ['rest', 'a', 'e', 'i', 'o', 'u', 'uo', 'mbp', 'tdnl', 'fv', 'sz', 'chtr'];
  const levels = [1, 3, 5, 7, 9, 11];
  for (const k of keys) {
    for (const lv of levels) {
      const img = new window.Image();
      img.src = mouthSpritePath(k, lv);
    }
  }
}

/**
 * Official 3D Ocean-Blue Fein Caterpillar Mascot wearing the Navy SoDiTEC Medallion
 * with 60fps real-time Web Audio FFT 12-viseme × 12-level lip-sync and expressive body motion.
 */
export default function FeinCaterpillar({
  size = 56,
  mood = 'idle',
  audioElement = null,
  audioLevel = 0,
}: {
  size?: number;
  mood?: CaterpillarMood;
  audioElement?: HTMLAudioElement | null;
  audioLevel?: number;
}) {
  const [mouthSrc, setMouthSrc] = useState('/fein-avatar/mouths/rest-02.png');
  const [talkEnergy, setTalkEnergy] = useState(0);
  const stateRef = useRef({
    priorT: 0,
    smoothAmp: 0,
    smoothLevel: 0,
    liveKey: 'a' as VisemeKey,
    pendingKey: '' as VisemeKey | '',
    sinceCandidate: 0,
  });

  useEffect(() => {
    preloadCoreMouthSprites();
  }, []);

  useEffect(() => {
    if (mood !== 'speaking') {
      setTalkEnergy(0);
      if (mood === 'listening') {
        setMouthSrc('/fein-avatar/mouths/rest-06.png');
      } else if (mood === 'thinking') {
        setMouthSrc('/fein-avatar/mouths/o-03.png');
      } else {
        setMouthSrc('/fein-avatar/mouths/rest-02.png');
      }
      return;
    }

    const bundle = audioElement ? getOrAttachAnalyser(audioElement) : null;
    if (bundle && audioElement) {
      let raf = 0;
      const st = stateRef.current;
      st.priorT = 0;

      const tick = (now: number) => {
        const dt = Math.min(100, Math.max(5, now - (st.priorT || now - 16)));
        st.priorT = now;

        bundle.analyser.getFloatTimeDomainData(bundle.timeData);
        bundle.analyser.getByteFrequencyData(bundle.bins);

        let power = 0;
        for (let i = 0; i < bundle.timeData.length; i++) {
          const x = bundle.timeData[i];
          power += x * x;
        }
        const rms = Math.sqrt(power / bundle.timeData.length);
        const alpha = 1 - Math.exp(-dt / (rms > st.smoothAmp ? 26 : 64));
        st.smoothAmp += (rms - st.smoothAmp) * alpha;

        if (st.smoothAmp < 0.006 || audioElement.paused) {
          st.smoothLevel = 0;
          setTalkEnergy(0);
          setMouthSrc('/fein-avatar/mouths/rest-02.png');
          raf = window.requestAnimationFrame(tick);
          return;
        }

        const hz = bundle.ctx.sampleRate / bundle.analyser.fftSize;
        const band = (from: number, to: number) => {
          let sum = 0;
          const low = Math.ceil(from / hz);
          const high = Math.min(bundle.bins.length, Math.ceil(to / hz));
          const span = bundle.analyser.maxDecibels - bundle.analyser.minDecibels;
          for (let i = low; i < high; i++) {
            const db = (bundle.bins[i] / 255) * span + bundle.analyser.minDecibels;
            sum += Math.pow(10, db / 10);
          }
          return sum / Math.max(1, high - low);
        };

        const low = band(110, 420);
        const mid = band(420, 1050);
        const wide = band(1050, 2400);
        const high = band(2900, 7000);

        let desired: VisemeKey = 'a';
        if (high > mid * 1.38 && high > low * 0.3) desired = 'sz';
        else if (high > mid * 0.88 && high > low * 0.28) desired = 'chtr';
        else if (wide > mid * 0.96 && wide > low * 0.26) desired = 'i';
        else if (wide > mid * 0.48) desired = 'e';
        else if (low > mid * 3.9) desired = 'u';
        else if (low > mid * 2.2) desired = 'o';
        else if (low > mid * 1.48) desired = 'uo';
        else if (st.smoothAmp < 0.024) desired = 'mbp';

        if (desired === st.liveKey) {
          st.pendingKey = '';
        } else {
          if (st.pendingKey !== desired) {
            st.pendingKey = desired;
            st.sinceCandidate = now;
          }
          if (now - st.sinceCandidate >= 54) {
            st.liveKey = desired;
            st.pendingKey = '';
          }
        }

        const targetLevel = 1 + 11 * smoothstep(Math.min(1, Math.log1p(st.smoothAmp * 36) / Math.log(6)));
        st.smoothLevel += (targetLevel - st.smoothLevel) * (1 - Math.exp(-dt / 38));
        const quantized = Math.max(1, Math.min(12, Math.round(st.smoothLevel)));
        setMouthSrc(mouthSpritePath(st.liveKey, quantized));
        setTalkEnergy(Math.min(1, st.smoothLevel / 12));
        raf = window.requestAnimationFrame(tick);
      };

      raf = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(raf);
    }

    // Fallback expressive multi-viseme syllable cadence when AudioContext stream is external
    let stepIdx = 0;
    const timer = window.setInterval(() => {
      const [vKey, baseLv] = FALLBACK_SPEECH_SEQUENCE[stepIdx % FALLBACK_SPEECH_SEQUENCE.length];
      stepIdx++;
      const lv = audioLevel > 0 ? Math.max(2, Math.min(12, Math.round(audioLevel))) : baseLv;
      setMouthSrc(mouthSpritePath(vKey, lv));
      setTalkEnergy(vKey === 'rest' || vKey === 'mbp' ? 0.18 : 0.72);
    }, 72);
    return () => window.clearInterval(timer);
  }, [mood, audioElement, audioLevel]);

  const dynamicTransform =
    mood === 'speaking' && talkEnergy > 0.05
      ? `translateY(${(-talkEnergy * 5.5).toFixed(2)}px) scale(${(1 + talkEnergy * 0.025).toFixed(3)}, ${(1 + talkEnergy * 0.038).toFixed(3)}) rotate(${(Math.sin(talkEnergy * 9) * 1.8).toFixed(2)}deg)`
      : undefined;

  return (
    <span
      className={`sd-official-fein sd-official-fein-${mood}`}
      style={{
        position: 'relative',
        display: 'inline-block',
        width: size,
        height: size,
        flexShrink: 0,
        userSelect: 'none',
        transform: dynamicTransform,
        transition: mood === 'speaking' ? 'transform 55ms linear' : 'transform 260ms ease',
        transformOrigin: '50% 86%',
      }}
      role="img"
      aria-label="Sâu xanh Fein — Trợ lý AI của CLB SoDiTEC"
    >
      <img
        src="/fein-avatar/layers/base.png"
        alt=""
        draggable={false}
        style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }}
      />
      <img
        src={mouthSrc}
        alt=""
        draggable={false}
        style={{
          position: 'absolute',
          left: '24.80469%',
          top: '34.96094%',
          width: '31.64063%',
          height: '20.50781%',
          pointerEvents: 'none',
        }}
      />
    </span>
  );
}

/**
 * Prominent Centerpiece Fein Conversational Stage placed immediately above the chat input box
 * across every chat panel on the website so learners always see Fein moving and lip-syncing face-to-face.
 */
export function FeinLiveStage({
  mood,
  audioElement = null,
  audioLevel = 0,
  size = 162,
  statusText,
  onPressFein,
}: {
  mood: CaterpillarMood;
  audioElement?: HTMLAudioElement | null;
  audioLevel?: number;
  size?: number;
  statusText?: string;
  onPressFein?: () => void;
}) {
  const label =
    statusText ||
    (mood === 'speaking'
      ? '🔊 Fein đang trò chuyện cùng bạn…'
      : mood === 'listening'
        ? '🎙️ Fein đang lắng nghe bạn…'
        : mood === 'thinking'
          ? '💭 Fein đang suy nghĩ…'
          : 'Chạm vào Fein để nói trực tiếp');

  return (
    <div className={`sd-fein-chat-stage sd-fein-chat-stage-${mood}`}>
      <button
        type="button"
        className="sd-fein-chat-stage-actor"
        onClick={onPressFein}
        title="Chạm vào Sâu Fein để bật micro trò chuyện"
        style={{ cursor: onPressFein ? 'pointer' : 'default' }}
      >
        {(mood === 'speaking' || mood === 'listening') && (
          <span className="sd-fein-chat-stage-halo" aria-hidden="true" />
        )}
        <FeinCaterpillar
          size={size}
          mood={mood}
          audioElement={audioElement}
          audioLevel={audioLevel}
        />
      </button>
      <span className={`sd-fein-chat-stage-pill is-${mood}`} role="status">
        {label}
      </span>
    </div>
  );
}
