import type { Segment } from '@/types/Transcript';

const BRACKETED = /^\s*[([].*[)\]]\s*$/;

/** A backing line together with who sings it, which is not always what its own `voice` says. */
export type BackingSegment = Segment & { singer?: Segment['voice'] };

/**
 * Backing vocals: lines marked `backing`, or written between brackets as they are in most lyric
 * files. They sing over the lead, so they are shown on a line of their own instead of in the
 * sequence of lead lines.
 */
export const isBackingSegment = (segment: Segment): boolean =>
  segment.voice === 'backing' || BRACKETED.test(segment.text);

/**
 * A bracketed piece cut out of a line ("shallow" in "In the (shallow)") keeps no singer of its
 * own, so it takes the singer of the line it was cut from: the duet line it falls inside.
 */
const singerOfBacking = (backing: Segment, main: readonly Segment[]): Segment['voice'] => {
  if (backing.voice === 'duet' || backing.voice === 'both') {
    return backing.voice;
  }
  const parent = main.find(
    (line) => line.start <= backing.start + 0.05 && line.end >= backing.start - 0.05,
  );

  return parent?.voice === 'duet' || parent?.voice === 'both' ? parent.voice : undefined;
};

export const splitVoices = (
  segments: readonly Segment[],
): { main: Segment[]; backing: BackingSegment[] } => {
  const main = segments.filter((segment) => !isBackingSegment(segment));

  return {
    main,
    backing: segments
      .filter(isBackingSegment)
      .map((segment) => Object.assign({}, segment, { singer: singerOfBacking(segment, main) })),
  };
};
