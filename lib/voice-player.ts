/**
 * One audio element for everything Fein says. Phones only play sound from an element that the visitor has
 * already started with a tap, so a new element per sentence would stay silent there.
 */
const SILENCE = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
const PLAYBACK_STARTED = 'rf-playback-started';

let player: HTMLAudioElement | null = null;
let context: AudioContext | null = null;

export function voicePlayer(): HTMLAudioElement {
  if (!player) {
    player = new Audio();
    player.preload = 'auto';
  }
  return player;
}

/** The context that Fein's mouth reads the voice through. */
export function voiceContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (context && context.state !== 'closed') return context;
  const Context =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  try {
    context = Context ? new Context() : null;
  } catch {
    context = null;
  }
  return context;
}

/** Call inside a tap or key press, before the first sound. */
export function unlockVoicePlayer(): void {
  void voiceContext()?.resume().catch(() => {});
  const el = voicePlayer();
  if (!el.paused) return;
  el.onended = el.onerror = el.onpause = null;
  el.src = SILENCE;
  void el.play().catch(() => {});
}

/** Plays one clip. Resolves true only when it was heard to the end. */
export function playClip(url: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const el = voicePlayer();
  return new Promise((resolve) => {
    const finish = (heard: boolean) => {
      el.onended = el.onerror = el.onpause = null;
      signal.removeEventListener('abort', stop);
      resolve(heard);
    };
    const stop = () => {
      el.pause();
      finish(false);
    };
    signal.addEventListener('abort', stop, { once: true });
    el.onended = () => finish(true);
    el.onerror = () => finish(false);
    // A phone call or an unplugged headset pauses the element without an `ended` event.
    el.onpause = () => {
      if (!el.ended) finish(false);
    };
    el.src = url;
    el.play().catch(() => finish(false));
  });
}

/** Lecture players announce themselves, so an open microphone never records the lecturer as the learner's answer. */
export function announcePlayback(): void {
  window.dispatchEvent(new Event(PLAYBACK_STARTED));
}

export function onPlaybackStarted(listener: () => void): () => void {
  window.addEventListener(PLAYBACK_STARTED, listener);
  return () => window.removeEventListener(PLAYBACK_STARTED, listener);
}

/** An abort signal that also fires after `ms`, so a lost connection cannot leave a screen waiting forever. */
export function deadline(ms: number, parent?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Quá thời gian chờ.', 'TimeoutError')), ms);
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  if (parent?.aborted) controller.abort(parent.reason);
  else parent?.addEventListener('abort', () => controller.abort(parent.reason), { once: true });
  return controller.signal;
}
