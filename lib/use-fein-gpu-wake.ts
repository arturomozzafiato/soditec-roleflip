'use client';

import { useEffect, useState } from 'react';

export type FeinGpuPowerState = 'sleeping' | 'waking' | 'awake';

interface WakeSnapshot {
  powerState: FeinGpuPowerState;
  wakeProgress: number;
  initialChecked: boolean;
}

// Re-verify GPU health if idle on the client for > 3.5 minutes (in case Cloud Run scaled back to 0)
const EXPECTED_COLD_WAKE_MS = 14_200;
const CLIENT_REVERIFY_IDLE_MS = 3.5 * 60_000;

let snapshot: WakeSnapshot = {
  powerState: 'sleeping', // Every web session starts sleeping by default until status check confirms awake
  wakeProgress: 0,
  initialChecked: false,
};

let lastClientVerifiedAwakeAt = 0;
let initialCheckPromise: Promise<FeinGpuPowerState> | null = null;
let initialRoutePrewarmDone = false;
let activeWakePromise: Promise<boolean> | null = null;
let progressTimer: number | null = null;

const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function updateSnapshot(patch: Partial<WakeSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

function stopProgressTicker() {
  if (progressTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(progressTimer);
    progressTimer = null;
  }
}

function startWakeProgressTicker(startedAtMs: number) {
  stopProgressTicker();
  if (typeof window === 'undefined') return;
  updateSnapshot({ powerState: 'waking', wakeProgress: 4 });
  progressTimer = window.setInterval(() => {
    const elapsed = Date.now() - startedAtMs;
    // Smooth eased curve: reaches ~88% around 13s and asymptotically approaches 97% until GPU confirms hot
    let pct: number;
    if (elapsed <= EXPECTED_COLD_WAKE_MS) {
      const t = elapsed / EXPECTED_COLD_WAKE_MS;
      const eased = 1 - Math.pow(1 - t, 1.65);
      pct = Math.round(4 + eased * 88);
    } else {
      const extra = (elapsed - EXPECTED_COLD_WAKE_MS) / 8_000;
      pct = Math.min(98, Math.round(92 + (1 - Math.exp(-extra)) * 6));
    }
    if (snapshot.powerState === 'waking' && pct !== snapshot.wakeProgress) {
      updateSnapshot({ wakeProgress: pct });
    }
  }, 250);
}

/**
 * Runs once when the user enters the website:
 * Asks `GET /api/tts/status` (non-waking!) whether the GPU is already awake.
 * - If awake -> Fein switches to `awake` (`idle`) immediately.
 * - If sleeping -> Fein remains peacefully `sleeping` with closed eyes & `Zzz`.
 * - If currently waking -> joins the live `waking` animation.
 */
export function checkInitialFeinGpuStatus(): Promise<FeinGpuPowerState> {
  if (typeof window === 'undefined') return Promise.resolve('sleeping');
  if (initialCheckPromise) return initialCheckPromise;

  initialCheckPromise = (async () => {
    try {
      const res = await fetch('/api/tts/status', { cache: 'no-store' });
      if (!res.ok) {
        updateSnapshot({ initialChecked: true });
        return snapshot.powerState;
      }
      const data = (await res.json()) as {
        awake?: boolean;
        state?: FeinGpuPowerState;
      };
      if (data.awake || data.state === 'awake') {
        stopProgressTicker();
        lastClientVerifiedAwakeAt = Date.now();
        updateSnapshot({ powerState: 'awake', wakeProgress: 100, initialChecked: true });
        return 'awake';
      }
      if (data.state === 'waking') {
        updateSnapshot({ initialChecked: true });
        void ensureFeinGpuAwake();
        return 'waking';
      }
      updateSnapshot({ powerState: 'sleeping', wakeProgress: 0, initialChecked: true });
      return 'sleeping';
    } catch {
      updateSnapshot({ initialChecked: true });
      return snapshot.powerState;
    }
  })();

  return initialCheckPromise;
}

export function markFeinGpuVerifiedAwake() {
  stopProgressTicker();
  lastClientVerifiedAwakeAt = Date.now();
  if (snapshot.powerState !== 'awake' || snapshot.wakeProgress !== 100) {
    updateSnapshot({ powerState: 'awake', wakeProgress: 100, initialChecked: true });
  }
}

/**
 * Ensures the GPU voice engine is awake before starting voice conversation / dictation / TTS:
 * - If recently verified awake -> resolves `true` in `0ms`!
 * - Otherwise probes `POST /api/tts/warmup` (`mode: "trigger"`):
 *   • If GPU is already hot in Cloud Run -> marks `awake` in `<100ms` (no 15s animation!).
 *   • If GPU is genuinely sleeping -> immediately transitions Sâu Fein into `waking` («Sâu Fein đang thức dậy…»)
 *     for ~12–15s synchronized with `POST /api/tts/warmup` (`mode: "await"`), then transitions to `awake`!
 */
export function ensureFeinGpuAwake(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(true);
  if (
    snapshot.powerState === 'awake' &&
    lastClientVerifiedAwakeAt > 0 &&
    Date.now() - lastClientVerifiedAwakeAt < CLIENT_REVERIFY_IDLE_MS
  ) {
    return Promise.resolve(true);
  }
  if (activeWakePromise) return activeWakePromise;

  activeWakePromise = (async () => {
    const startedAt = Date.now();
    try {
      // If Fein is currently shown as sleeping, show subtle waking start only once confirmed cold (<=750ms)
      // OR immediately if we already know powerState === 'sleeping'!
      const wasKnownSleeping = snapshot.powerState === 'sleeping' && snapshot.initialChecked;
      if (wasKnownSleeping) {
        startWakeProgressTicker(startedAt);
      }

      const trigRes = await fetch('/api/tts/warmup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'trigger' }),
      });
      const trigData = (await trigRes.json().catch(() => ({}))) as {
        awake?: boolean;
        coldBoot?: boolean;
        state?: FeinGpuPowerState;
      };

      // Fast path: GPU was ALREADY awake in Cloud Run! Cancel any waking ticker and switch straight to awake!
      if (trigRes.ok && trigData.awake && !trigData.coldBoot) {
        markFeinGpuVerifiedAwake();
        return true;
      }

      // Cold-boot path: GPU is genuinely sleeping and now warming up!
      // Resolve immediately as soon as the server confirms warm (zero artificial delay floor).
      if (snapshot.powerState !== 'waking') {
        startWakeProgressTicker(startedAt);
      }

      const gpuOk = await fetch('/api/tts/warmup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'await' }),
      })
        .then(async (r) => {
          const j = (await r.json().catch(() => ({}))) as { awake?: boolean };
          return Boolean(r.ok && j.awake !== false);
        })
        .catch(() => false);

      stopProgressTicker();
      updateSnapshot({ wakeProgress: 100 });

      if (gpuOk) {
        markFeinGpuVerifiedAwake();
        return true;
      }
      // Even if custom GPU failed and server falls back to secondary TTS, mark awake for session usability
      markFeinGpuVerifiedAwake();
      return false;
    } catch {
      markFeinGpuVerifiedAwake();
      return false;
    } finally {
      activeWakePromise = null;
    }
  })();

  return activeWakePromise;
}

export function getFeinGpuWakeSnapshot(): WakeSnapshot {
  return snapshot;
}

export function useFeinGpuWakeState(): WakeSnapshot {
  const [state, setState] = useState<WakeSnapshot>(snapshot);

  useEffect(() => {
    const onUpdate = () => setState(snapshot);
    listeners.add(onUpdate);
    onUpdate();

    // Wake Fein's GPU engine immediately whenever a visitor enters the website so there is zero wait when they speak.
    void ensureFeinGpuAwake();
    if (!initialRoutePrewarmDone) {
      initialRoutePrewarmDone = true;
      void fetch('/api/fein/global', { method: 'GET', cache: 'no-store' }).catch(() => {});
    }

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        (lastClientVerifiedAwakeAt === 0 ||
          Date.now() - lastClientVerifiedAwakeAt >= CLIENT_REVERIFY_IDLE_MS)
      ) {
        void ensureFeinGpuAwake();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      listeners.delete(onUpdate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return state;
}
