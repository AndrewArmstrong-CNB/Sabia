import type { Transcript } from './types';

/** How close, in screen pixels, a block must come to something before it snaps to it. */
export const SNAP_PIXELS = 8;

/** Times a dragged block can snap to: other words' starts and ends, the playhead and where the voice starts. */
export function snapTargets(
  transcript: Transcript,
  dragged: Set<number>,
  playhead: number,
  onsets: number[],
): number[] {
  const times = [playhead, ...onsets];
  for (const segment of transcript.segments) {
    for (const word of segment.words) {
      if (!dragged.has(word.id)) {
        times.push(word.start, word.end);
      }
    }
  }
  return times;
}

/** The target closest to `value` within `threshold` seconds, or null. */
export function nearest(value: number, targets: number[], threshold: number): number | null {
  let best: number | null = null;
  let distance = threshold;
  for (const target of targets) {
    const gap = Math.abs(target - value);
    if (gap <= distance) {
      best = target;
      distance = gap;
    }
  }
  return best;
}
