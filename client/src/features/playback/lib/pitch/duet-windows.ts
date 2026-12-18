import type { DuetPart } from '@/types/DuetPart';
import type { Segment } from '@/types/Transcript';

import type { ReferencePitchTrack } from './state';

export type SingingWindow = readonly [start: number, end: number];

const PAD_BEFORE_SEC = 0.2;
const PAD_AFTER_SEC = 0.3;

/** Who sings the line: backing vocals go with the lead, and a shared line belongs to both. */
const singsLine = (part: DuetPart, segment: Segment): boolean =>
  segment.voice === 'both' ||
  (part === 'duet' ? segment.voice === 'duet' : segment.voice !== 'duet');

/** The stretches of the song a singer of this part is expected to sing. */
export const singingWindows = (segments: readonly Segment[], part: DuetPart): SingingWindow[] =>
  segments
    .filter((segment) => singsLine(part, segment))
    .map((segment) => [segment.start - PAD_BEFORE_SEC, segment.end + PAD_AFTER_SEC] as const);

export const inWindows = (windows: readonly SingingWindow[], time: number): boolean =>
  windows.some(([start, end]) => time >= start && time <= end);

/** How much of the reference voice falls inside the windows: the most this singer can score on. */
export const singableWithin = (
  track: ReferencePitchTrack,
  windows: readonly SingingWindow[],
): number =>
  track.pitches.reduce<number>(
    (total, pitch, index) =>
      pitch !== null && inWindows(windows, index * track.intervalSec)
        ? total + track.intervalSec
        : total,
    0,
  );
