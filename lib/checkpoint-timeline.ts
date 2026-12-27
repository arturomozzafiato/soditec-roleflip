import type { Checkpoint } from './types';

export type Timeline = {
  duration: number;
  stepTimings?: { start: number; end: number }[];
  boardEnds?: number[];
};

/**
 * Moves each question to the same moment of a new recording. Steps are matched one to one when both
 * recordings have the same steps, then boards, and otherwise only the total length is scaled.
 */
export function remapCheckpoints(checkpoints: Checkpoint[], before: Timeline, after: Timeline): Checkpoint[] {
  const stepEnds = (t: Timeline) => (t.stepTimings ?? []).map((s) => s.end);
  const paired = (a: number[], b: number[]) => a.length > 0 && a.length === b.length;
  const [from, to] = paired(stepEnds(before), stepEnds(after))
    ? [stepEnds(before), stepEnds(after)]
    : paired(before.boardEnds ?? [], after.boardEnds ?? [])
      ? [before.boardEnds!, after.boardEnds!]
      : [[], []];
  const oldMarks = [0, ...from, Math.max(before.duration, from.at(-1) ?? 0)];
  const newMarks = [0, ...to, Math.max(after.duration, to.at(-1) ?? 0)];

  const move = (time: number) => {
    // Saved times are rounded, so a question at the end of a step can sit a few milliseconds past it.
    const onMark = oldMarks.findIndex((mark, i) => i > 0 && Math.abs(mark - time) <= 0.02);
    if (onMark > 0) return newMarks[onMark];
    const i = oldMarks.findIndex((mark) => mark >= time);
    if (i < 0) return newMarks[newMarks.length - 1];
    if (i === 0) return 0;
    const share = (time - oldMarks[i - 1]) / Math.max(0.001, oldMarks[i] - oldMarks[i - 1]);
    return newMarks[i - 1] + share * (newMarks[i] - newMarks[i - 1]);
  };

  const used = new Set<number>();
  return checkpoints
    .map((checkpoint) => {
      let at = Number(Math.min(after.duration, Math.max(0.5, move(checkpoint.at))).toFixed(2));
      while (used.has(at) && at > 1) at = Number((at - 0.25).toFixed(2));
      used.add(at);
      const reviewStart = Number(Math.max(0, Math.min(at - 0.2, move(checkpoint.reviewStart))).toFixed(2));
      return { ...checkpoint, at, reviewStart };
    })
    .sort((a, b) => a.at - b.at);
}
