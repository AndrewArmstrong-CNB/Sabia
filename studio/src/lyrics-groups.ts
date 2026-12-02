import { lineText, MIN_WORD, nextId, refit, type Selection } from './lyrics-edit';
import type { Segment, Transcript, Word } from './types';

const MAX_RUN = 8;
const MIN_RUN = 2;

/** Where a word sits in its line, found by its id; null once it is gone. */
export function locate(transcript: Transcript, id: number): Selection | null {
  for (const [segment, line] of transcript.segments.entries()) {
    const word = line.words.findIndex((candidate) => candidate.id === id);
    if (word >= 0) {
      return { segment, word };
    }
  }
  return null;
}

export type Times = { start: number; end: number };

/** Sets the start and end of many words at once; each line's span follows its words. */
export function applyTimes(transcript: Transcript, updates: Map<number, Times>): Transcript {
  const segments = transcript.segments.map((segment) => {
    if (!segment.words.some((word) => updates.has(word.id))) {
      return segment;
    }
    const words = segment.words.map((word) => {
      const times = updates.get(word.id);
      if (times === undefined) {
        return word;
      }
      const start = Math.max(0, times.start);
      return { ...word, start, end: Math.max(start + MIN_WORD, times.end) };
    });
    return refit({ ...segment, words });
  });
  return { ...transcript, segments };
}

export function removeWords(transcript: Transcript, ids: number[]): Transcript {
  const gone = new Set(ids);
  const segments = transcript.segments.flatMap((segment) => {
    const words = segment.words.filter((word) => !gone.has(word.id));
    if (words.length === segment.words.length) {
      return [segment];
    }
    if (words.length === 0) {
      return [];
    }
    const separator = segment.text.includes(' ') ? ' ' : '';
    return [refit({ ...segment, text: lineText(words, separator), words })];
  });
  return { ...transcript, segments };
}

/**
 * Splits a word into parts, each with its own time. With two parts and a
 * position inside the word, the cut is at that position; otherwise the word's
 * time is shared out evenly. Every part but the last keeps a trailing hyphen,
 * which is how a syllable is told apart from a word.
 */
export function splitWord(
  transcript: Transcript,
  at: Selection,
  parts: string[],
  position: number | null,
): Transcript {
  const segment = transcript.segments[at.segment];
  const word = segment?.words[at.word];
  if (segment === undefined || word === undefined || parts.length < 2) {
    return transcript;
  }
  const cut =
    position !== null &&
    parts.length === 2 &&
    position > word.start + MIN_WORD &&
    position < word.end - MIN_WORD
      ? position
      : null;
  const step = (word.end - word.start) / parts.length;
  const firstId = nextId(transcript);
  const pieces: Word[] = parts.map((text, index) => {
    const last = index === parts.length - 1;
    const first = index === 0;
    return {
      id: first ? word.id : firstId + index - 1,
      word: last || text.endsWith('-') ? text : `${text}-`,
      start: cut !== null && !first ? cut : word.start + index * step,
      end: cut !== null && first ? cut : word.start + (index + 1) * step,
    };
  });
  const words = [
    ...segment.words.slice(0, at.word),
    ...pieces,
    ...segment.words.slice(at.word + 1),
  ];
  const separator = segment.text.includes(' ') ? ' ' : '';
  const segments = transcript.segments.map((line, index) =>
    index === at.segment ? refit({ ...line, text: lineText(words, separator), words }) : line,
  );
  return { ...transcript, segments };
}

/** Joins a word with the one after it in the same line (a syllable's hyphen is dropped). */
export function mergeWithNext(transcript: Transcript, at: Selection): Transcript {
  const segment = transcript.segments[at.segment];
  const first = segment?.words[at.word];
  const second = segment?.words[at.word + 1];
  if (segment === undefined || first === undefined || second === undefined) {
    return transcript;
  }
  const merged: Word = {
    id: first.id,
    word: `${first.word.replace(/-$/, '')}${second.word}`,
    start: first.start,
    end: second.end,
  };
  const words = [...segment.words.slice(0, at.word), merged, ...segment.words.slice(at.word + 2)];
  const separator = segment.text.includes(' ') ? ' ' : '';
  const segments = transcript.segments.map((line, index) =>
    index === at.segment ? refit({ ...line, text: lineText(words, separator), words }) : line,
  );
  return { ...transcript, segments };
}

/** A repeated section: its lines, as the id of each line's first word, for every time it occurs. */
export type Repeat = { key: string; sample: string; lines: number; instances: number[][] };

const normalized = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

const lineId = (segment: Segment): number => segment.words[0]?.id ?? -1;

/** Where each run of `length` untaken, non-blank lines starts, grouped by the text of the run. */
function runsOfLength(keys: string[], taken: boolean[], length: number): Map<string, number[]> {
  const starts = new Map<string, number[]>();
  for (let from = 0; from + length <= keys.length; from += 1) {
    const run = keys.slice(from, from + length);
    if (run.some((key) => key === '') || taken.slice(from, from + length).some(Boolean)) {
      continue;
    }
    const key = run.join('|');
    starts.set(key, [...(starts.get(key) ?? []), from]);
  }
  return starts;
}

/** Keeps the starts that do not overlap the one before them. */
const apartFrom = (positions: number[], length: number): number[] =>
  positions.filter((start, index) => index === 0 || start >= (positions[index - 1] ?? 0) + length);

/** Runs of lines that sing again later, longest first, never overlapping (choruses, repeated verses). */
export function detectRepeats(transcript: Transcript): Repeat[] {
  const keys = transcript.segments.map((segment) => normalized(segment.text));
  const taken = keys.map(() => false);
  const found: Repeat[] = [];

  for (let length = MAX_RUN; length >= MIN_RUN; length -= 1) {
    for (const [key, positions] of runsOfLength(keys, taken, length)) {
      const apart = apartFrom(positions, length);
      if (apart.length < 2) {
        continue;
      }
      for (const start of apart) {
        taken.fill(true, start, start + length);
      }
      found.push({
        key,
        sample: transcript.segments[apart[0] ?? 0]?.text ?? '',
        lines: length,
        instances: apart.map((start) =>
          transcript.segments.slice(start, start + length).map((segment) => lineId(segment)),
        ),
      });
    }
  }
  return found.toSorted((a, b) => b.lines - a.lines);
}

const segmentById = (transcript: Transcript, id: number): Segment | undefined =>
  transcript.segments.find((segment) => lineId(segment) === id);

/**
 * Makes every other occurrence of a linked section follow the one that holds a
 * touched word: same words, and the same timing counted from the start of its
 * own section. Lines whose word count differs are left alone.
 */
export function syncRepeats(
  transcript: Transcript,
  links: Repeat[],
  touched: number[],
): Transcript {
  let current = transcript;
  for (const link of links) {
    const source = link.instances.find((instance) =>
      instance.some((id) => {
        const segment = segmentById(current, id);
        return segment?.words.some((word) => touched.includes(word.id)) === true;
      }),
    );
    if (source === undefined) {
      continue;
    }
    current = copyShape(
      current,
      source,
      link.instances.filter((other) => other !== source),
    );
  }
  return current;
}

function copyShape(transcript: Transcript, source: number[], targets: number[][]): Transcript {
  const from = source.map((id) => segmentById(transcript, id));
  const anchor = from[0]?.words[0]?.start;
  if (anchor === undefined || from.some((segment) => segment === undefined)) {
    return transcript;
  }
  const replaced = new Map<number, Segment>();
  for (const target of targets) {
    const lines = target.map((id) => segmentById(transcript, id));
    const base = lines[0]?.words[0]?.start;
    if (base === undefined) {
      continue;
    }
    lines.forEach((line, index) => {
      const model = from[index];
      if (line === undefined || model === undefined || line.words.length !== model.words.length) {
        return;
      }
      const words = line.words.map((word, at) => {
        const origin = model.words[at];
        return origin === undefined
          ? word
          : {
              ...word,
              word: origin.word,
              start: Math.max(0, base + (origin.start - anchor)),
              end: Math.max(0, base + (origin.end - anchor)),
            };
      });
      const separator = line.text.includes(' ') ? ' ' : '';
      replaced.set(lineId(line), refit({ ...line, text: lineText(words, separator), words }));
    });
  }
  return {
    ...transcript,
    segments: transcript.segments.map((segment) => replaced.get(lineId(segment)) ?? segment),
  };
}
