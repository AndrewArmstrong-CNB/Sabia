import { z } from 'zod';

export const songSchema = z.object({
  path: z.string(),
  file_hash: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  album_art_path: z.string().nullable(),
  duration_secs: z.number(),
  is_analyzed: z.boolean(),
  language: z.string().nullable(),
  transcript_source: z.string().nullable(),
  no_stems: z.boolean(),
});

export const songPageSchema = z.object({ processed: z.array(songSchema), count: z.number() });

export const audioPathsSchema = z.object({
  instrumental: z.string(),
  vocals: z.string().nullable(),
});

const wordSchema = z.object({ word: z.string(), start: z.number(), end: z.number() });
const segmentSchema = z.object({
  text: z.string(),
  start: z.number(),
  end: z.number(),
  words: z.array(wordSchema),
  voice: z.enum(['duet', 'backing']).nullish(),
});

export const transcriptSchema = z.object({
  language: z.string().nullish(),
  segments: z.array(segmentSchema),
});

export type Song = z.infer<typeof songSchema>;
export type AudioPaths = z.infer<typeof audioPathsSchema>;

/** `id` only exists in the editor: it keeps a block mounted while it is dragged. */
export type Word = z.infer<typeof wordSchema> & { id: number };
export type Segment = Omit<z.infer<typeof segmentSchema>, 'words' | 'voice'> & {
  words: Word[];
  /** Who sings the line when it is not the lead voice. */
  voice?: 'duet' | 'backing';
};
export type Transcript = { segments: Segment[] };

export const parseTranscript = (value: unknown): Transcript => {
  const parsed = transcriptSchema.parse(value);
  let next = 0;
  const segments: Segment[] = [];
  for (const segment of parsed.segments) {
    const words: Word[] = [];
    for (const word of segment.words) {
      next += 1;
      words.push({ word: word.word, start: word.start, end: word.end, id: next });
    }
    segments.push({
      text: segment.text,
      start: segment.start,
      end: segment.end,
      words,
      voice: segment.voice ?? undefined,
    });
  }
  return { segments };
};
