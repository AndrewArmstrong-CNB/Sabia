import { t } from '@/i18n';
import type { Segment } from '@/types/Transcript';

// Small timing leads keep lyric transitions visually in sync with the audio.
export const LYRICS_LEAD = 0.15;
export const WORD_HIGHLIGHT_LEAD = 0.25;
export const SEGMENT_LINGER = 0.5;
export const GAP_THRESHOLD_SEC = 3.5;
export const BUBBLE_COUNTDOWN_SEC = 3.0;

/** Finds the displayed segment, using `hint` to skip already-passed entries. */
export function findCurrentSegment(segments: Segment[], time: number, hint: number): number {
  const start = hint < segments.length && time >= segments[hint].start - LYRICS_LEAD ? hint : 0;

  for (let i = start; i < segments.length; i++) {
    if (time >= segments[i].end + SEGMENT_LINGER) {
      const next = i + 1;

      // Keep a finished line through short pauses until the next line's lead-in.
      if (
        next < segments.length &&
        segments[next].start - segments[i].end < GAP_THRESHOLD_SEC &&
        time < segments[next].start - LYRICS_LEAD
      ) {
        return i;
      }

      continue;
    }

    const next = i + 1;
    if (next < segments.length && time >= segments[next].start - LYRICS_LEAD) {
      return next;
    }

    return i;
  }

  return Math.max(0, segments.length - 1);
}

export function computeLyricGapCaption(
  segments: Segment[],
  time: number,
  segIdx: number,
): string | null {
  const seg = segments.at(segIdx);
  if (!seg) {
    return null;
  }

  // Intro gaps do not get a HUD caption.
  if (segIdx === 0) {
    return null;
  }

  const gapBefore = seg.start - segments[segIdx - 1].end;
  const timeUntil = seg.start - time;
  const inGap = gapBefore >= GAP_THRESHOLD_SEC && timeUntil > LYRICS_LEAD;
  if (!inGap) {
    return null;
  }

  return t('playback.lyrics.nextIn', { seconds: Math.ceil(timeUntil) });
}

/**
 * Seconds until the lyrics resume when the song is in a long instrumental stretch (the intro
 * included), else null. Lines may overlap, so the last end of any earlier line counts.
 */
export function secondsUntilLyrics(segments: Segment[], time: number): number | null {
  const next = segments.find((segment) => segment.start - LYRICS_LEAD > time);
  if (next === undefined) {
    return null;
  }
  // A line counts as begun from its lead-in on, as it does for `next`, so no instant sits between them.
  const before = segments.filter((segment) => segment.start - LYRICS_LEAD <= time);
  const lastEnd = before.reduce((latest, segment) => Math.max(latest, segment.end), 0);
  if (time < lastEnd + SEGMENT_LINGER || next.start - lastEnd < GAP_THRESHOLD_SEC) {
    return null;
  }

  return next.start - time;
}

const NEIGHBOURS = 3;

/**
 * The lines to show at once: the current one, plus any other line sung over it (two singers at
 * the same time, or a duet line over a lead line). Lines that only follow one another are not
 * grouped, so a plain sequence still shows one line at a time.
 */
export function concurrentLines(segments: Segment[], index: number, time: number): number[] {
  const current = segments[index];
  const group: number[] = [];
  for (
    let i = Math.max(0, index - NEIGHBOURS);
    i <= Math.min(segments.length - 1, index + NEIGHBOURS);
    i++
  ) {
    const other = segments[i];
    const overlaps = other.start < current.end && other.end > current.start;
    const live = time >= other.start - LYRICS_LEAD && time <= other.end + SEGMENT_LINGER;
    if (i === index || (overlaps && live)) {
      group.push(i);
    }
  }

  return group;
}
