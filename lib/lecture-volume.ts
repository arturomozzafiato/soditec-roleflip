/** Every slider starts here for someone who has never moved it. */
export const DEFAULT_VOLUME = 100;

/**
 * Through two speakers the music file measures -13.5 LUFS and lecture voices -16 to -19 LUFS. At 18% of its
 * own volume the music sits 10 to 12 dB under the voice: easy to hear, without covering a quiet sentence.
 */
export const MUSIC_AT_FULL = 0.18;

const share = (percent: number) => Math.max(0, Math.min(100, percent)) / 100;

/** Turns the three sliders (0 to 100) into the volumes of the two audio elements (0 to 1). */
export function lectureMix(master: number, lecture: number, music: number) {
  return {
    lecture: share(master) * share(lecture),
    music: share(master) * share(music) * MUSIC_AT_FULL,
  };
}

/** A saved slider position, or the default when nothing usable was saved. */
export function savedVolume(stored: string | null): number {
  if (stored === null || stored.trim() === '') return DEFAULT_VOLUME;
  const percent = Number(stored);
  return Number.isFinite(percent) ? Math.max(0, Math.min(100, Math.round(percent))) : DEFAULT_VOLUME;
}
