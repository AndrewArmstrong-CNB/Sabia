import { cutAtBrackets, gluedWords, laneOf, stamp, taggedWords, type Lane } from './lyrics-edit';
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

/** The words as spans, spaced as the line is. */
function spansOf(segment: Segment): string {
  const written = gluedWords(segment);
  return segment.words
    .map((word, index) => {
      const space = index === 0 || written[index]?.glued === true ? '' : ' ';
      return `${space}<span begin="${clock(word.start)}" end="${clock(word.end)}">${escapeXml(word.word)}</span>`;
    })
    .join('');
}

/** The `ttm:agent` of a line; a list of agents means they sing it together. */
const AGENT: Record<Lane, string> = { lead: 'v1', duet: 'v2', both: 'v1 v2', backing: 'v1' };

/** One line as a paragraph; backing vocals sit in a background span of their own. */
function paragraph(segment: Segment, number: number): string {
  const lane = laneOf(segment);
  const spans = spansOf(segment);
  const body = lane === 'backing' ? `<span ttm:role="x-bg">${spans}</span>` : spans;
  const agent = AGENT[lane];
  return `      <p begin="${clock(segment.start)}" end="${clock(segment.end)}" itunes:key="L${number}" ttm:agent="${agent}">${body}</p>`;
}

/**
 * Word-timed lyrics as Apple Music TTML: each line a paragraph, each word a
 * span, a second singer as agent `v2` and backing vocals as background spans.
 */
export function toTtml(transcript: Transcript, language: string | null): string {
  const duet = transcript.segments.some((segment) => ['duet', 'both'].includes(laneOf(segment)));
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

/** Seconds from a TTML time: `h:mm:ss.fff`, `m:ss.fff`, `12.5s`, `300ms` or plain seconds; `null` when it is none of them. */
function toSeconds(value: string | null): number | null {
  const text = value?.trim() ?? '';
  const offset = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(text);
  if (offset !== null) {
    return Number(offset[1]) / (offset[2] === 'ms' ? 1000 : 1);
  }
  if (!/^\d+(?::\d+){0,2}(?:\.\d+)?$/.test(text)) {
    return null;
  }
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

const textOf = (node: Node): string => node.textContent ?? '';

/** `glued`: no space separates it from the word before. */
type Token = { start: number; end: number; text: string; glued: boolean };

/** Kana and hanzi: scripts written without spaces, where every timed span is a word of its own. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Adds a timed span as a word, or as a syllable of the previous word when no space came between them. */
function addSpan(words: Token[], span: Element, start: number, spaced: boolean) {
  const text = textOf(span).trim();
  const end = toSeconds(span.getAttribute('end')) ?? start;
  const last = words.at(-1);
  const glued = !spaced && last !== undefined;
  if (glued && !UNSPACED.test(`${last.text.slice(-1)}${text.slice(0, 1)}`)) {
    last.text += text;
    last.end = end;
  } else if (text !== '') {
    words.push({ start, end, text, glued });
  }
}

/** The timed words of a paragraph, in order. */
function wordsOf(root: Element): Token[] {
  const words: Token[] = [];
  let spaced = true;
  const walk = (node: Node) => {
    if (!(node instanceof Element)) {
      spaced ||= /\s/.test(textOf(node));
      return;
    }
    const start = toSeconds(node.getAttribute('begin'));
    if (start !== null && node.children.length === 0) {
      addSpan(words, node, start, spaced);
      spaced = false;
    } else {
      node.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return words.flatMap((word) =>
    cutAtBrackets(word).map((piece, at) => Object.assign(piece, { glued: word.glued && at === 0 })),
  );
}

type Line = { start: number; end: number | null; text: string };

const agentsOf = (para: Element): string[] =>
  (para.getAttribute('ttm:agent') ?? '').split(/\s+/).filter(Boolean);

/** Apple Music names both singers as one more agent; `v1` and `v2` are the singers even when each is a group. */
const groupsOf = (doc: Document): string[] =>
  [...doc.getElementsByTagName('ttm:agent')]
    .filter((agent) => agent.getAttribute('type') === 'group')
    .map((agent) => agent.getAttribute('xml:id') ?? '')
    .filter((id) => id !== 'v1' && id !== 'v2');

const singerOf = (para: Element, groups: string[]): string => {
  const agents = agentsOf(para);
  const together = agents.some((agent) => groups.includes(agent));
  if (together || agents.includes('v2')) {
    return together || agents.includes('v1') ? 'v12: ' : 'v2: ';
  }
  return 'v1: ';
};

/** One paragraph as an LRC line, with the time of every word when it has them; `null` when it has no time or no text. */
function lineOf(para: Element, duet: boolean, groups: string[]): Line | null {
  const words = wordsOf(para);
  const start = toSeconds(para.getAttribute('begin')) ?? words[0]?.start;
  const text = textOf(para).replace(/\s+/g, ' ').trim();
  if (start === undefined || text === '') {
    return null;
  }
  const singer = duet ? singerOf(para, groups) : '';
  const body = words.length > 0 ? taggedWords(words) : text;
  return {
    start,
    end: toSeconds(para.getAttribute('end')) ?? words.at(-1)?.end ?? null,
    text: `[${stamp(start)}] ${singer}${body}`,
  };
}

/**
 * Enhanced LRC from a TTML file, the form the import reads: a time for each line and, when the
 * file times its words (Apple Music style), for each word. A second singer becomes `v2:`.
 */
export function ttmlToLrc(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') !== null) {
    throw new Error('Arquivo TTML inválido.');
  }
  const paragraphs = [...doc.getElementsByTagName('p')];
  const duet = paragraphs.some((p) => agentsOf(p).includes('v2'));
  const groups = groupsOf(doc);
  const lines = paragraphs.map((p) => lineOf(p, duet, groups)).filter((line) => line !== null);
  if (lines.length === 0) {
    throw new Error('O TTML não tem linhas com tempo.');
  }
  // Close a line where it ends before the next one begins, like the LRC the editor writes.
  const out = lines.flatMap((line, index) => {
    const next = lines[index + 1]?.start ?? Infinity;
    return line.end !== null && next - line.end > 0.05
      ? [line.text, `[${stamp(line.end)}]`]
      : [line.text];
  });
  return `${out.join('\n')}\n`;
}
