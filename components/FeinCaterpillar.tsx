'use client';

import { useEffect, useRef, useState } from 'react';
import { voiceContext } from '@/lib/voice-player';

export type CaterpillarMood =
  | 'idle'
  | 'speaking'
  | 'listening'
  | 'thinking'
  | 'sleeping'
  | 'waking';

type VisemeKey = 'rest' | 'mbp' | 'fv' | 'tdnl' | 'sz' | 'chtr' | 'a' | 'e' | 'i' | 'o' | 'u' | 'uo';

interface VisemeSlice {
  viseme: VisemeKey;
  endRatio: number;
  maxLevel: number;
}

const VISEME_MAX_LEVEL: Record<VisemeKey, number> = {
  rest: 2,
  mbp: 2,
  fv: 5,
  sz: 6,
  chtr: 7,
  tdnl: 7,
  i: 8,
  u: 8,
  e: 10,
  uo: 10,
  o: 11,
  a: 12,
};

function buildVisemeTimeline(rawText?: string): VisemeSlice[] {
  const text = (rawText || '').trim().toLowerCase();
  if (!text) return [];

  const tokens: Array<{ viseme: VisemeKey; weight: number }> = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] || '';
    const pair = ch + next;

    if (/[.,!?;:…—–\n]/.test(ch)) {
      tokens.push({ viseme: 'rest', weight: ch === ',' ? 1.6 : 2.6 });
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      tokens.push({ viseme: 'rest', weight: 0.32 });
      i += 1;
      continue;
    }
    if (pair === 'ph') {
      tokens.push({ viseme: 'fv', weight: 0.85 });
      i += 2;
      continue;
    }
    if (pair === 'ch' || pair === 'tr' || pair === 'sh' || pair === 'gi') {
      tokens.push({ viseme: 'chtr', weight: 0.9 });
      i += 2;
      continue;
    }
    if (pair === 'th' || pair === 'nh' || pair === 'ng' || pair === 'kh' || pair === 'gh') {
      tokens.push({ viseme: 'tdnl', weight: 0.85 });
      i += 2;
      continue;
    }
    if (pair === 'qu') {
      tokens.push({ viseme: 'u', weight: 1.0 });
      i += 2;
      continue;
    }
    if (/[mbp]/.test(ch)) {
      tokens.push({ viseme: 'mbp', weight: 0.78 });
    } else if (/[fv]/.test(ch)) {
      tokens.push({ viseme: 'fv', weight: 0.82 });
    } else if (/[sxz]/.test(ch)) {
      tokens.push({ viseme: 'sz', weight: 0.88 });
    } else if (/[dj]/.test(ch) || ch === 'đ') {
      tokens.push({ viseme: 'chtr', weight: 0.82 });
    } else if (/[tnlrcgkh]/.test(ch)) {
      tokens.push({ viseme: 'tdnl', weight: 0.72 });
    } else if (/[aàáảãạăằắẳẵặâầấẩẫậ]/.test(ch)) {
      tokens.push({ viseme: 'a', weight: 1.85 });
    } else if (/[eèéẻẽẹêềếểễệ]/.test(ch)) {
      tokens.push({ viseme: 'e', weight: 1.7 });
    } else if (/[iìíỉĩịyỳýỷỹỵ]/.test(ch)) {
      tokens.push({ viseme: 'i', weight: 1.55 });
    } else if (/[ơờớởỡợưừứửữự]/.test(ch)) {
      tokens.push({ viseme: 'uo', weight: 1.75 });
    } else if (/[oòóỏõọôồốổỗộ]/.test(ch)) {
      tokens.push({ viseme: 'o', weight: 1.8 });
    } else if (/[uùúủũụw]/.test(ch)) {
      tokens.push({ viseme: 'u', weight: 1.65 });
    }
    i += 1;
  }

  if (tokens.length === 0) return [];
  const total = tokens.reduce((acc, t) => acc + t.weight, 0) || 1;
  let acc = 0;
  return tokens.map((t) => {
    acc += t.weight;
    return {
      viseme: t.viseme,
      endRatio: acc / total,
      maxLevel: VISEME_MAX_LEVEL[t.viseme],
    };
  });
}

function lookupVisemeAtRatio(timeline: VisemeSlice[], ratio: number): VisemeSlice {
  const clamped = Math.max(0, Math.min(0.9999, ratio));
  let lo = 0;
  let hi = timeline.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].endRatio < clamped) lo = mid + 1;
    else hi = mid;
  }
  return timeline[lo];
}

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
  const ctx = voiceContext();
  // Routing the voice through a suspended context would mute it.
  if (!ctx || ctx.state !== 'running') return null;
  try {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.22;
    const src = ctx.createMediaElementSource(el);
    src.connect(analyser);
    analyser.connect(ctx.destination);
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
  for (const k of Object.keys(VISEME_MAX_LEVEL) as VisemeKey[]) {
    for (let lv = 1; lv <= VISEME_MAX_LEVEL[k]; lv++) {
      const img = new window.Image();
      img.decoding = 'async';
      img.src = mouthSpritePath(k, lv);
    }
  }
  for (const lid of ['/fein-avatar/layers/eyelids-closed.png', '/fein-avatar/layers/eyelids-half.png']) {
    const img = new window.Image();
    img.src = lid;
  }
}

/**
 * Official 3D Ocean-Blue Fein Caterpillar Mascot wearing the Navy SoDiTEC Medallion
 * with 60fps real-time Web Audio FFT 12-viseme × 12-level lip-sync, peaceful sleeping (`Zzz`) state,
 * and a 10–15s 3-act waking-up yawn & stretch choreography synchronized with Serverless L4 GPU boot.
 */
export default function FeinCaterpillar({
  size = 56,
  mood = 'idle',
  audioElement = null,
  audioLevel = 0,
  spokenText = '',
  wakeProgress = 0,
}: {
  size?: number;
  mood?: CaterpillarMood;
  audioElement?: HTMLAudioElement | null;
  audioLevel?: number;
  spokenText?: string;
  wakeProgress?: number;
}) {
  const [eyelidMode, setEyelidMode] = useState<'open' | 'half' | 'closed'>(
    mood === 'sleeping' ? 'closed' : 'open',
  );
  const actorRef = useRef<HTMLSpanElement | null>(null);
  const mouthRef = useRef<HTMLImageElement | null>(null);
  const lastMouthPathRef = useRef('/fein-avatar/mouths/rest-02.png');
  const setMouthImmediate = (nextPath: string) => {
    if (lastMouthPathRef.current === nextPath) return;
    lastMouthPathRef.current = nextPath;
    if (mouthRef.current) mouthRef.current.src = nextPath;
  };
  const setTalkEnergyImmediate = (_energy: number) => {
    // Keep Fein's body completely steady while speaking — only the mouth visemes animate.
    const el = actorRef.current;
    if (el && el.style.transform) el.style.transform = '';
  };
  const stateRef = useRef({
    priorT: 0,
    smoothAmp: 0,
    smoothLevel: 0,
    liveKey: 'a' as VisemeKey,
    pendingKey: '' as VisemeKey | '',
    sinceCandidate: 0,
  });

  const [contextRuns, setContextRuns] = useState(false);

  // About ninety small images: only for people who start talking with Fein.
  useEffect(() => {
    if (mood === 'speaking' || mood === 'listening') preloadCoreMouthSprites();
  }, [mood]);

  useEffect(() => {
    if (mood !== 'speaking' || !audioElement || contextRuns) return;
    let current = true;
    voiceContext()?.resume().then(() => current && setContextRuns(true), () => {});
    return () => {
      current = false;
    };
  }, [audioElement, contextRuns, mood]);

  // Eyelid & mouth choreography for sleeping, 12-15s waking, and natural idle blinks
  useEffect(() => {
    if (mood === 'sleeping') {
      setEyelidMode('closed');
      setTalkEnergyImmediate(0);
      let exhale = false;
      setMouthImmediate('/fein-avatar/mouths/rest-01.png');
      const sleepTimer = window.setInterval(() => {
        exhale = !exhale;
        setMouthImmediate(exhale ? '/fein-avatar/mouths/o-01.png' : '/fein-avatar/mouths/rest-01.png');
      }, 2200);
      return () => window.clearInterval(sleepTimer);
    }

    if (mood === 'waking') {
      setTalkEnergyImmediate(0);
      const started = performance.now();
      const timer = window.setInterval(() => {
        const sec = (performance.now() - started) / 1000;
        if (sec < 1.1) {
          setEyelidMode('closed');
          setMouthImmediate('/fein-avatar/mouths/rest-02.png');
        } else if (sec < 2.2) {
          setEyelidMode('half');
          setMouthImmediate('/fein-avatar/mouths/o-05.png');
        } else if (sec < 3.6) {
          setEyelidMode('closed');
          setMouthImmediate('/fein-avatar/mouths/o-10.png');
        } else if (sec < 4.6) {
          setEyelidMode('half');
          setMouthImmediate('/fein-avatar/mouths/o-04.png');
        } else if (sec < 9.6) {
          const blinkCycle = sec % 2.3;
          setEyelidMode(blinkCycle < 0.18 ? 'closed' : 'half');
          setMouthImmediate(sec < 7.2 ? '/fein-avatar/mouths/rest-04.png' : '/fein-avatar/mouths/e-03.png');
        } else {
          const blinkCycle = sec % 2.6;
          setEyelidMode(blinkCycle < 0.14 ? 'closed' : 'open');
          setMouthImmediate('/fein-avatar/mouths/rest-06.png');
        }
      }, 160);
      return () => window.clearInterval(timer);
    }

    // Awake states: natural occasional blink every ~4.2s
    setEyelidMode('open');
    let reopen = 0;
    const blinkInterval = window.setInterval(() => {
      if (document.hidden) return;
      setEyelidMode('closed');
      reopen = window.setTimeout(() => setEyelidMode('open'), 130);
    }, 4200);
    return () => {
      window.clearInterval(blinkInterval);
      window.clearTimeout(reopen);
    };
  }, [mood]);

  useEffect(() => {
    if (mood === 'sleeping' || mood === 'waking') {
      return;
    }
    if (mood !== 'speaking') {
      stateRef.current.smoothAmp = 0;
      stateRef.current.smoothLevel = 0;
      setTalkEnergyImmediate(0);
      if (mood === 'listening') {
        setMouthImmediate('/fein-avatar/mouths/rest-06.png');
      } else if (mood === 'thinking') {
        setMouthImmediate('/fein-avatar/mouths/o-03.png');
      } else {
        setMouthImmediate('/fein-avatar/mouths/rest-02.png');
      }
      return;
    }

    const timeline = buildVisemeTimeline(spokenText);
    const bundle = audioElement ? getOrAttachAnalyser(audioElement) : null;
    if (bundle && audioElement) {
      let raf = 0;
      const st = stateRef.current;
      st.priorT = 0;

      const tick = (now: number) => {
        const dt = Math.min(80, Math.max(5, now - (st.priorT || now - 16)));
        st.priorT = now;

        if (audioElement.paused || audioElement.ended || audioElement.readyState < 2) {
          st.smoothAmp = 0;
          st.smoothLevel = 0;
          setTalkEnergyImmediate(0);
          setMouthImmediate('/fein-avatar/mouths/rest-02.png');
          raf = window.requestAnimationFrame(tick);
          return;
        }

        bundle.analyser.getFloatTimeDomainData(bundle.timeData);
        bundle.analyser.getByteFrequencyData(bundle.bins);

        let power = 0;
        for (let i = 0; i < bundle.timeData.length; i++) {
          const x = bundle.timeData[i];
          power += x * x;
        }
        const rms = Math.sqrt(power / bundle.timeData.length);
        // Fast attack (16ms) & crisp release (44ms) so mouth opens and closes right on syllable edges
        const alpha = 1 - Math.exp(-dt / (rms > st.smoothAmp ? 16 : 44));
        st.smoothAmp += (rms - st.smoothAmp) * alpha;

        if (st.smoothAmp < 0.008) {
          st.smoothLevel = 0;
          setTalkEnergyImmediate(0);
          setMouthImmediate('/fein-avatar/mouths/rest-02.png');
          raf = window.requestAnimationFrame(tick);
          return;
        }

        const energyNorm = smoothstep(Math.min(1, Math.log1p(st.smoothAmp * 42) / Math.log(6.2)));
        let chosenKey: VisemeKey = st.liveKey;
        let maxLevel = 12;

        if (timeline.length > 0 && Number.isFinite(audioElement.duration) && audioElement.duration > 0.12) {
          // 35ms visual lookahead compensates for human audiovisual sync perception
          const ratio = (audioElement.currentTime + 0.035) / audioElement.duration;
          const slice = lookupVisemeAtRatio(timeline, ratio);
          chosenKey = slice.viseme;
          maxLevel = slice.maxLevel;
          st.liveKey = chosenKey;
        } else {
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
          if (high > mid * 1.25 && high > low * 0.25) desired = 'sz';
          else if (high > mid * 0.78 && high > low * 0.22) desired = 'chtr';
          else if (wide > mid * 0.92 && wide > low * 0.22) desired = 'i';
          else if (wide > mid * 0.45) desired = 'e';
          else if (low > mid * 3.4) desired = 'u';
          else if (low > mid * 1.9) desired = 'o';
          else if (low > mid * 1.35) desired = 'uo';
          else if (st.smoothAmp < 0.022) desired = 'mbp';

          if (desired === st.liveKey) {
            st.pendingKey = '';
          } else {
            if (st.pendingKey !== desired) {
              st.pendingKey = desired;
              st.sinceCandidate = now;
            }
            if (now - st.sinceCandidate >= 26) {
              st.liveKey = desired;
              st.pendingKey = '';
            }
          }
          chosenKey = st.liveKey;
          maxLevel = VISEME_MAX_LEVEL[chosenKey];
        }

        const targetLevel =
          chosenKey === 'rest'
            ? 2
            : chosenKey === 'mbp'
              ? 1 + Math.round(energyNorm)
              : 1 + (maxLevel - 1) * energyNorm;
        st.smoothLevel += (targetLevel - st.smoothLevel) * (1 - Math.exp(-dt / 22));
        const quantized = Math.max(1, Math.min(maxLevel, Math.round(st.smoothLevel)));
        setMouthImmediate(mouthSpritePath(chosenKey, quantized));
        setTalkEnergyImmediate(Math.min(0.85, energyNorm * 0.85));
        raf = window.requestAnimationFrame(tick);
      };

      raf = window.requestAnimationFrame(tick);
      return () => {
        window.cancelAnimationFrame(raf);
        setTalkEnergyImmediate(0);
      };
    }

    // No HTMLAudioElement attached: only animate when a real live PCM audioLevel is flowing (never flap during fetch silence)
    if (audioLevel > 0.35) {
      const clampedLv = Math.max(2, Math.min(12, Math.round(audioLevel)));
      const fallbackKey: VisemeKey =
        clampedLv >= 10 ? 'a' : clampedLv >= 8 ? 'o' : clampedLv >= 6 ? 'e' : clampedLv >= 4 ? 'i' : 'tdnl';
      setMouthImmediate(mouthSpritePath(fallbackKey, clampedLv));
      setTalkEnergyImmediate(Math.min(0.8, clampedLv / 12));
    } else {
      setMouthImmediate('/fein-avatar/mouths/rest-02.png');
      setTalkEnergyImmediate(0);
    }
    return () => {
      setTalkEnergyImmediate(0);
    };
  }, [mood, audioElement, audioLevel, spokenText, contextRuns]);

  const eyelidSrc =
    eyelidMode === 'closed'
      ? '/fein-avatar/layers/eyelids-closed.png'
      : eyelidMode === 'half'
        ? '/fein-avatar/layers/eyelids-half.png'
        : null;

  return (
    <span
      ref={actorRef}
      className={`sd-official-fein sd-official-fein-${mood}${mood === 'speaking' && audioElement ? ' sd-official-fein-reactive' : ''}`}
      data-fein-mood={mood}
      data-wake-progress={mood === 'waking' ? Math.round(wakeProgress) : undefined}
      style={{
        position: 'relative',
        display: 'inline-block',
        width: size,
        height: size,
        flexShrink: 0,
        userSelect: 'none',
        transformOrigin: '50% 86%',
      }}
      role="img"
      aria-label={
        mood === 'sleeping'
          ? 'Sâu Fein đang ngủ'
          : mood === 'waking'
            ? 'Sâu Fein đang thức dậy'
            : 'Sâu xanh Fein — Trợ lý AI của CLB SoDiTEC'
      }
    >
      <img
        src="/fein-avatar/layers/base.png"
        alt=""
        draggable={false}
        style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }}
      />
      {eyelidSrc && (
        <img
          src={eyelidSrc}
          alt=""
          draggable={false}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
          }}
        />
      )}
      <img
        ref={mouthRef}
        src={lastMouthPathRef.current}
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

      {/* Peaceful Floating Sleep Bubbles (`z · Z · Z`) when Fein is sleeping */}
      {mood === 'sleeping' && size >= 34 && (
        <span className="sd-fein-zzz-cloud" aria-hidden="true">
          <i className="sd-fein-zzz z1">z</i>
          <i className="sd-fein-zzz z2">Z</i>
          {size >= 56 && <i className="sd-fein-zzz z3">Z</i>}
        </span>
      )}

      {/* Sunrise Sparkle Rays when Fein is waking up */}
      {mood === 'waking' && size >= 44 && (
        <span className="sd-fein-wake-sparkles" aria-hidden="true">
          <i className="w1">✦</i>
          <i className="w2">☀</i>
        </span>
      )}
    </span>
  );
}

/**
 * Prominent Centerpiece Fein Conversational Stage placed immediately above the chat input box
 * across every chat panel on the website so learners always see Fein sleeping, waking up, or lip-syncing.
 */
export function FeinLiveStage({
  mood,
  audioElement = null,
  audioLevel = 0,
  spokenText = '',
  size = 162,
  wakeProgress = 0,
  statusText,
  onPressFein,
}: {
  mood: CaterpillarMood;
  audioElement?: HTMLAudioElement | null;
  audioLevel?: number;
  spokenText?: string;
  size?: number;
  wakeProgress?: number;
  statusText?: string;
  onPressFein?: () => void;
}) {
  const label =
    statusText ||
    (mood === 'waking'
      ? `🌅 Sâu Fein đang thức dậy… ${wakeProgress > 0 ? `${Math.min(99, Math.round(wakeProgress))}%` : ''}`.trim()
      : mood === 'sleeping'
        ? '💤 Sâu Fein đang ngủ · Chạm để gọi Fein dậy'
        : mood === 'speaking'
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
        title={
          mood === 'sleeping'
            ? 'Chạm để đánh thức Sâu Fein và trò chuyện'
            : mood === 'waking'
              ? 'Sâu Fein đang khởi động giọng nói AI…'
              : 'Chạm vào Sâu Fein để bật micro trò chuyện'
        }
        style={{ cursor: onPressFein ? 'pointer' : 'default' }}
      >
        {(mood === 'speaking' || mood === 'listening' || mood === 'waking') && (
          <span
            className={`sd-fein-chat-stage-halo ${mood === 'waking' ? 'is-sunrise' : ''}`}
            aria-hidden="true"
          />
        )}
        <FeinCaterpillar
          size={size}
          mood={mood}
          audioElement={audioElement}
          audioLevel={audioLevel}
          spokenText={spokenText}
          wakeProgress={wakeProgress}
        />
      </button>
      <span className={`sd-fein-chat-stage-pill is-${mood}`} role="status" aria-live="polite">
        {label}
      </span>
      {mood === 'waking' && (
        <div
          className="sd-fein-wake-bar"
          role="progressbar"
          aria-label="Tiến độ Sâu Fein đang thức dậy"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(wakeProgress)}
        >
          <i style={{ width: `${Math.max(6, Math.min(100, Math.round(wakeProgress)))}%` }} />
        </div>
      )}
    </div>
  );
}
