import { laneOf } from './lyrics-edit';
import type { Segment, Transcript } from './types';

const escapeXml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** `m:ss.mmm`, the clock form timed-text lyrics use. */
const clock = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds * 1000));
  const minutes = Math.floor(total / 60000);
  const rest = total % 60000;
  return `${minutes}:${String(Math.floor(rest / 1000)).padStart(2, '0')}.${String(rest % 1000).padStart(3, '0')}`;
};

const spansOf = (segment: Segment, separator: string): string =>
  segment.words
    .map(
      (word) =>
        `<span begin="${clock(word.start)}" end="${clock(word.end)}">${escapeXml(word.word)}</span>`,
    )
    .join(separator);

/** One line as a paragraph; backing vocals sit in a background span of their own. */
function paragraph(segment: Segment, number: number): string {
  const lane = laneOf(segment);
  const separator = segment.text.includes(' ') ? ' ' : '';
  const spans = spansOf(segment, separator);
  const body = lane === 'backing' ? `<span ttm:role="x-bg">${spans}</span>` : spans;
  const agent = lane === 'duet' ? 'v2' : 'v1';
  return `      <p begin="${clock(segment.start)}" end="${clock(segment.end)}" itunes:key="L${number}" ttm:agent="${agent}">${body}</p>`;
}

/**
 * Word-timed lyrics as Apple Music TTML: each line a paragraph, each word a
 * span, a second singer as agent `v2` and backing vocals as background spans.
 */
export function toTtml(transcript: Transcript, language: string | null): string {
  const duet = transcript.segments.some((segment) => laneOf(segment) === 'duet');
  const end = Math.max(0, ...transcript.segments.map((segment) => segment.end));
  const agents = [
    '      <ttm:agent type="person" xml:id="v1"/>',
    ...(duet ? ['      <ttm:agent type="person" xml:id="v2"/>'] : []),
  ];
  const first = transcript.segments[0]?.start ?? 0;
  const lines = transcript.segments.map((segment, index) => paragraph(segment, index + 1));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="${escapeXml(language ?? 'und')}">`,
    '  <head>',
    '    <metadata>',
    ...agents,
    '    </metadata>',
    '  </head>',
    `  <body dur="${clock(end)}">`,
    `    <div begin="${clock(first)}" end="${clock(end)}">`,
    ...lines,
    '    </div>',
    '  </body>',
    '</tt>',
    '',
  ].join('\n');
}
