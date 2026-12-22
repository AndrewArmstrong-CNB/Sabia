import type { Segment, Transcript, Word } from './types';

export const MIN_WORD = 0.05;

/** A word with new text: its romanized reading described the old text, so it goes. */
function retext(word: Word, text: string): Word {
  if (text === word.word) {
    return word;
  }
  return { ...word, word: text, reading: undefined };
}

export type Selection = { segment: number; word: number };

/** What the word inspector can change; an empty `reading` clears the romanized reading. */
export type WordChange = { word?: string; start?: number; end?: number; reading?: string };

/** A line's new words as text, spaced as the line was; a word ending in a hyphen is a syllable that joins the next one. */
export function lineText(words: Segment['words'], line: Segment): string {
  const spaced = line.text.includes(' ');
  const glued = new Set(gluedWords(line).flatMap((word) => (word.glued ? [word.id] : [])));
  return words.reduce((text, word, index) => {
    const joins = !spaced || glued.has(word.id) || words[index - 1]?.word.endsWith('-') === true;
    return index === 0 ? word.word : `${text}${joins ? '' : ' '}${word.word}`;
  }, '');
}

export const refit = (segment: Segment): Segment => {
  if (segment.words.length === 0) {
    return segment;
  }
  return {
    ...segment,
    start: Math.min(...segment.words.map((word) => word.start)),
    end: Math.max(...segment.words.map((word) => word.end)),
  };
};

/** Replaces one word's fields; the line's own span follows its words. */
export function editWord(transcript: Transcript, at: Selection, change: WordChange): Transcript {
  const segments = transcript.segments.map((segment, index) => {
    if (index !== at.segment) {
      return segment;
    }
    const words = segment.words.map((word, position) => {
      if (position !== at.word) {
        return word;
      }
      const start = Math.max(0, change.start ?? word.start);
      const end = Math.max(start + MIN_WORD, change.end ?? word.end);
      const edited = retext(word, change.word ?? word.word);
      const reading = change.reading === undefined ? edited.reading : change.reading;
      return { ...edited, reading: reading === '' ? undefined : reading, start, end };
    });
    const text = change.word === undefined ? segment.text : lineText(words, segment);
    return refit({ ...segment, text, words });
  });
  return { ...transcript, segments };
}

export function removeWord(transcript: Transcript, at: Selection): Transcript {
  const segments = transcript.segments.flatMap((segment, index) => {
    if (index !== at.segment) {
      return [segment];
    }
    const words = segment.words.filter((_, position) => position !== at.word);
    if (words.length === 0) {
      return [];
    }
    return [refit({ ...segment, text: lineText(words, segment), words })];
  });
  return { ...transcript, segments };
}

/** Index of the line being sung at `seconds`, or the last one that already started. */
export function lineAt(segments: Segment[], seconds: number): number {
  let current = -1;
  for (let index = 0; index < segments.length; index += 1) {
    if ((segments[index]?.start ?? Infinity) <= seconds) {
      current = index;
    }
  }
  return current;
}

const NEW_WORD_SECONDS = 0.4;
const NEW_LINE_SECONDS = 3;
const PASTED_WORD_SECONDS = 0.5;

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '');

export const nextId = (transcript: Transcript): number =>
  Math.max(0, ...transcript.segments.flatMap((segment) => segment.words.map((word) => word.id))) +
  1;

/** A line whose words share `[start, end]` equally; `firstId` numbers them. */
function spreadLine(text: string, start: number, end: number, firstId: number): Segment {
  const words = wordsOf(text);
  const step = (end - start) / Math.max(words.length, 1);
  return {
    text: words.join(' '),
    start,
    end,
    words: words.map((word, index) => ({
      id: firstId + index,
      word,
      start: start + index * step,
      end: start + (index + 1) * step,
    })),
  };
}

const byStart = (a: Segment, b: Segment): number => a.start - b.start;

/** Puts a new line at `start`, spread over the given length, keeping lines in time order. */
export function addLine(
  transcript: Transcript,
  text: string,
  start: number,
  seconds = NEW_LINE_SECONDS,
): Transcript {
  const line = spreadLine(
    text,
    Math.max(0, start),
    Math.max(0, start) + seconds,
    nextId(transcript),
  );
  return { ...transcript, segments: [...transcript.segments, line].toSorted(byStart) };
}

export function removeLine(transcript: Transcript, index: number): Transcript {
  return { ...transcript, segments: transcript.segments.filter((_, at) => at !== index) };
}

/** Rewrites a line's words. Same word count keeps every time; otherwise the line's span is re-spread. */
export function setLineText(transcript: Transcript, index: number, text: string): Transcript {
  const segments = transcript.segments.map((segment, at) => {
    if (at !== index) {
      return segment;
    }
    const words = wordsOf(text);
    if (words.length === segment.words.length) {
      return {
        ...segment,
        text: words.join(' '),
        words: segment.words.map((word, position) => retext(word, words[position] ?? word.word)),
      };
    }
    return spreadLine(text, segment.start, segment.end, nextId(transcript));
  });
  return { ...transcript, segments };
}

/** A new word right after the selected one, for a short moment. */
export function addWordAfter(transcript: Transcript, at: Selection, text: string): Transcript {
  const id = nextId(transcript);
  const segments = transcript.segments.map((segment, index) => {
    const anchor = segment.words[at.word];
    if (index !== at.segment || anchor === undefined) {
      return segment;
    }
    const added = { id, word: text, start: anchor.end, end: anchor.end + NEW_WORD_SECONDS };
    const words = [
      ...segment.words.slice(0, at.word + 1),
      added,
      ...segment.words.slice(at.word + 1),
    ];
    return refit({ ...segment, text: lineText(words, segment), words });
  });
  return { ...transcript, segments };
}

/** Lyrics typed or pasted without times: every word gets a placeholder time, to be set by tapping or dragging. */
export function fromPlainText(text: string): Transcript {
  const segments: Segment[] = [];
  let clock = 0;
  let id = 1;
  for (const line of text.split('\n')) {
    const count = wordsOf(line).length;
    if (count > 0) {
      segments.push(spreadLine(line, clock, clock + count * PASTED_WORD_SECONDS, id));
      clock += count * PASTED_WORD_SECONDS;
      id += count;
    }
  }
  return { segments };
}

/** The word after `at`, crossing into the next line when this one ends. */
export function nextWord(transcript: Transcript, at: Selection): Selection | null {
  const segment = transcript.segments[at.segment];
  if (segment !== undefined && at.word + 1 < segment.words.length) {
    return { segment: at.segment, word: at.word + 1 };
  }
  const next = transcript.segments[at.segment + 1];
  return next === undefined ? null : { segment: at.segment + 1, word: 0 };
}

/** Marks the start of a word at `now` and closes the word before it. */
export function tapWord(transcript: Transcript, at: Selection, now: number): Transcript {
  const marked = editWord(transcript, at, { start: now, end: now + NEW_WORD_SECONDS });
  const previous =
    at.word > 0
      ? { segment: at.segment, word: at.word - 1 }
      : {
          segment: at.segment - 1,
          word: (transcript.segments[at.segment - 1]?.words.length ?? 1) - 1,
        };
  const before = marked.segments[previous.segment]?.words[previous.word];
  if (before === undefined || before.end <= now) {
    return marked;
  }
  return editWord(marked, previous, { end: now });
}

export type Lane = 'lead' | 'duet' | 'both' | 'backing';

const bracketed = (text: string): boolean => /^\s*[([].*[)\]]\s*$/.test(text);

/** The singer's lane for a line; text written in brackets is backing vocals even when it was never labelled. */
export function laneOf(segment: Segment): Lane {
  if (segment.voice === 'backing' || bracketed(segment.text)) {
    return 'backing';
  }
  return segment.voice === 'duet' || segment.voice === 'both' ? segment.voice : 'lead';
}

const OPENING = /^[(（]/;
const CLOSING = /[)）]$/;

/** The words with the parentheses around the line added or taken off; the readings only lose theirs. */
const wrapWords = (words: Segment['words'], wrap: boolean): Segment['words'] =>
  words.map((word, index) => {
    const first = index === 0;
    const last = index === words.length - 1;
    if (wrap) {
      const open = first && !OPENING.test(word.word) ? '(' : '';
      const close = last && !CLOSING.test(word.word) ? ')' : '';
      return { ...word, word: `${open}${word.word}${close}` };
    }
    const bare = (text: string): string => {
      const opened = first ? text.replace(OPENING, '') : text;
      return last ? opened.replace(CLOSING, '') : opened;
    };
    const reading = typeof word.reading === 'string' ? bare(word.reading) : undefined;
    return { ...word, word: bare(word.word), reading };
  });

type Run = { words: Segment['words']; backing: boolean };

/** A line's words in order, grouped into lead words and runs between parentheses; an opening with no closing stays lead. */
function runsOf(words: Segment['words']): Run[] {
  const runs: Run[] = [];
  let lead: Segment['words'] = [];
  let at = 0;
  while (at < words.length) {
    const closing = OPENING.test(words[at]?.word ?? '')
      ? words.findIndex((word, index) => index >= at && CLOSING.test(word.word))
      : -1;
    if (closing < 0) {
      lead.push(...words.slice(at, at + 1));
      at += 1;
    } else {
      runs.push(...(lead.length === 0 ? [] : [{ words: lead, backing: false }]));
      lead = [];
      runs.push({ words: words.slice(at, closing + 1), backing: true });
      at = closing + 1;
    }
  }
  return [...runs, ...(lead.length === 0 ? [] : [{ words: lead, backing: false }])];
}

/** Kanji with its own reading beside it, 舗道(みち): not a second voice. */
const READING = /[\u4E00-\u9FFF々][(（][\u3041-\u3096ー]+[)）]/;
const BRACKET_EDGE = /(?<![(（])(?=[(（])|(?<=[)）])(?=[\s\p{L}\p{N}])/u;

const cutText = (text: string): string[] =>
  READING.test(text)
    ? [text]
    : text
        .split(BRACKET_EDGE)
        .map((part) => part.trim())
        .filter((part) => part !== '');

type Piece = { text: string; start: number; end: number };

/** A timed text may hold a whole phrase with both voices in it; cut at the parentheses, its time shared by length. */
export function cutAtBrackets({ text, start, end }: Piece): Piece[] {
  const parts = cutText(text);
  if (parts.length < 2) {
    return [{ text, start, end }];
  }
  const step = (end - start) / parts.join('').length;
  let from = start;
  return parts.map((part) => {
    const piece = { text: part, start: from, end: from + step * part.length };
    from = piece.end;
    return piece;
  });
}

function cutWord(word: Word, takeId: () => number): Word[] {
  const pieces = cutAtBrackets({ text: word.word, start: word.start, end: word.end });
  if (pieces.length < 2) {
    return [word];
  }
  const readings = cutText(word.reading ?? '');
  return pieces.map(({ text, start, end }, index) => ({
    id: index === 0 ? word.id : takeId(),
    word: text,
    reading: readings.length === pieces.length ? readings[index] : undefined,
    start,
    end,
  }));
}

/** Lines that mix lead words with words between parentheses become one line of each, the parenthesised ones as backing vocals. */
export function splitBacking(transcript: Transcript): Transcript {
  let id = nextId(transcript);
  const takeId = () => id++;
  const segments = transcript.segments.flatMap((segment) => {
    const line = {
      ...segment,
      words: segment.words.flatMap((word) => cutWord(word, takeId)),
    };
    const runs = runsOf(line.words);
    if (runs.length < 2) {
      return [segment];
    }
    return runs.map(({ words, backing }) =>
      Object.assign({}, segment, {
        voice: backing ? ('backing' as const) : segment.voice,
        words,
        start: words[0]?.start ?? segment.start,
        end: words.at(-1)?.end ?? segment.end,
        text: lineText(words, line),
      }),
    );
  });
  return { ...transcript, segments };
}

/** Puts a line in a lane. Backing lines are written between parentheses, which is how they are told apart elsewhere. */
export function setLane(transcript: Transcript, index: number, lane: Lane): Transcript {
  const segments = transcript.segments.map((segment, at) => {
    if (at !== index) {
      return segment;
    }
    const wasBacking = laneOf(segment) === 'backing';
    const words =
      wasBacking === (lane === 'backing')
        ? segment.words
        : wrapWords(segment.words, lane === 'backing');
    const voice = lane === 'lead' ? undefined : lane;
    return { ...segment, voice, words, text: lineText(words, segment) };
  });
  return { ...transcript, segments };
}

export const stamp = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds * 1000));
  const minutes = Math.floor(total / 60000);
  const rest = total % 60000;
  return `${String(minutes).padStart(2, '0')}:${String(Math.floor(rest / 1000)).padStart(2, '0')}.${String(rest % 1000).padStart(3, '0')}`;
};

/** How a line names its singer in LRC. */
const SINGER: Record<Lane, string> = { lead: 'v1', duet: 'v2', both: 'v12', backing: 'v1' };

const GAP_BEFORE_END_MARK = 0.05;

/** Words as Enhanced LRC tags, with a space only where the line has one (Japanese and Chinese have none). */
export const taggedWords = (words: { start: number; text: string; glued: boolean }[]): string =>
  words
    .map(({ start, text, glued }) =>
      glued ? `<${stamp(start)}>${text}` : ` <${stamp(start)}> ${text}`,
    )
    .join('')
    .trimStart();

/** Each word of a line with whether the line writes it right after the one before, with no space. */
export function gluedWords({ text, words }: Segment) {
  let at = 0;
  return words.map(({ id, start, word }, index) => {
    const found = text.indexOf(word, at);
    const glued = index > 0 && found === at;
    at = found < 0 ? at : found + word.length;
    return { id, start, text: word, glued };
  });
}

/** Enhanced LRC: a time for each line and for each word, with a closing mark where a line ends before the next begins. */
export function toEnhancedLrc(transcript: Transcript): string {
  const lines: string[] = [];
  // With a second singer the lines say who sings them (`v1:` / `v2:`), as duet LRC files do.
  const duet = transcript.segments.some(
    (segment) => segment.voice === 'duet' || segment.voice === 'both',
  );
  transcript.segments.forEach((segment, index) => {
    const words = taggedWords(gluedWords(segment));
    const singer = duet ? `${SINGER[segment.voice ?? 'lead']}: ` : '';
    lines.push(`[${stamp(segment.start)}] ${singer}${words}`);
    const following = transcript.segments[index + 1];
    if (following === undefined || following.start - segment.end > GAP_BEFORE_END_MARK) {
      lines.push(`[${stamp(segment.end)}]`);
    }
  });
  return `${lines.join('\n')}\n`;
}

/** Moves every line and word by `seconds`, never before the start of the song. */
export function shiftAll(transcript: Transcript, seconds: number): Transcript {
  const first = transcript.segments[0]?.start ?? 0;
  const delta = Math.max(seconds, -first);
  return {
    ...transcript,
    segments: transcript.segments.map((segment) => ({
      ...segment,
      start: segment.start + delta,
      end: segment.end + delta,
      words: segment.words.map((word) => ({
        ...word,
        start: word.start + delta,
        end: word.end + delta,
      })),
    })),
  };
}

/** The readings of the whole lyrics as text: one line per lyric line, one entry per word (the word itself where it has no reading). */
export function readingsText(transcript: Transcript): string {
  return transcript.segments
    .map((segment) => segment.words.map((word) => word.reading ?? word.word).join(' '))
    .join('\n');
}

/** Replaces the reading of the words in the map, by word id; the other words keep theirs. */
export const withReadings = (
  transcript: Transcript,
  readings: ReadonlyMap<number, string | undefined>,
): Transcript => ({
  ...transcript,
  segments: transcript.segments.map((segment) => ({
    ...segment,
    words: segment.words.map((word) =>
      readings.has(word.id) ? { ...word, reading: readings.get(word.id) } : word,
    ),
  })),
});

const lettersIn = (text: string): number => text.replaceAll(/[^\p{L}\p{N}]/gu, '').length;

/** Cuts the entries into one group per weight, in order, each group holding about its share of the letters. */
function distribute(entries: string[], weights: number[]): string[] {
  const sizes = entries.map(lettersIn);
  const letters = sizes.reduce((sum, size) => sum + size, 0);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let next = 0;
  let used = 0;
  let seen = 0;
  return weights.map((weight, index) => {
    seen += weight;
    const target = (seen / total) * letters;
    const first = next;
    while (next < entries.length) {
      const size = sizes[next] ?? 0;
      if (index < weights.length - 1 && used + size / 2 > target) {
        break;
      }
      used += size;
      next += 1;
    }
    return entries.slice(first, next).join(' ');
  });
}

/**
 * Sets the readings from text shaped like `readingsText`: a line of text for each lyric line. When a
 * line has another number of entries than words (a reading spelt with other word breaks), its entries
 * are shared among the words by length. A line with no text is left as it was; its number (from 1) is
 * returned so the user can fix it.
 */
export function setReadings(
  transcript: Transcript,
  text: string,
): { transcript: Transcript; skipped: number[] } {
  const rows = text.split('\n').map((row) => row.trim().split(/\s+/).filter(Boolean));
  const skipped: number[] = [];
  const segments = transcript.segments.map((segment, index) => {
    const entries = rows[index] ?? [];
    if (entries.length === 0) {
      skipped.push(index + 1);
      return segment;
    }
    const parts =
      entries.length === segment.words.length
        ? entries
        : distribute(
            entries,
            segment.words.map((word) => Math.max(lettersIn(word.reading ?? word.word), 1)),
          );
    const words = segment.words.map((word, at) => {
      const reading = parts[at] ?? '';
      return { ...word, reading: reading === '' || reading === word.word ? undefined : reading };
    });
    return { ...segment, words };
  });
  return { transcript: { ...transcript, segments }, skipped };
}
