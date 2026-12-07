import type { Segment } from '@/types/Transcript';

const BRACKETED = /^\s*[([].*[)\]]\s*$/;

/**
 * Backing vocals: lines marked `backing`, or written between brackets as they are in most lyric
 * files. They sing over the lead, so they are shown on a line of their own instead of in the
 * sequence of lead lines.
 */
export const isBackingSegment = (segment: Segment): boolean =>
  segment.voice === 'backing' || BRACKETED.test(segment.text);

export const splitVoices = (
  segments: readonly Segment[],
): { main: Segment[]; backing: Segment[] } => ({
  main: segments.filter((segment) => !isBackingSegment(segment)),
  backing: segments.filter(isBackingSegment),
});
