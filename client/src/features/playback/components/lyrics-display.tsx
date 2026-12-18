import { memo, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { clampPlaybackScale } from '@/features/playback/lib/display-scale';
import {
  DUET_SUNG_RGB,
  DUET_UNSUNG_RGB,
  resolveLyricsStyle,
  type ResolvedLyricsStyle,
} from '@/features/playback/lib/lyrics-style';
import {
  usePlaybackTransportActions,
  usePlaybackTransportState,
} from '@/features/playback/providers';
import {
  BUBBLE_COUNTDOWN_SEC,
  concurrentLines,
  findCurrentSegment,
  GAP_THRESHOLD_SEC,
  LYRICS_LEAD,
  SEGMENT_LINGER,
  WORD_HIGHLIGHT_LEAD,
} from '@/features/playback/utils/lyrics-gap';
import { splitVoices, type BackingSegment } from '@/features/playback/utils/lyrics-voice';
import { isScreenMode } from '@/features/screen/screen-mode';
import { cn } from '@/shared/utils/cn';
import type { AppConfig } from '@/types/AppConfig';
import type { LyricsStyle } from '@/types/LyricsStyle';
import type { Segment, Word } from '@/types/Transcript';

type WordStyle = {
  rgb: string;
  opacity: number;
};

const buildStyles = (sungRgb: string, unsungRgb: string) =>
  ({
    unsung: { rgb: unsungRgb, opacity: 0.5 },
    unsungEstimated: { rgb: 'rgb(255,200,100)', opacity: 0.4 },
    sung: { rgb: sungRgb, opacity: 1.0 },
    nextLine: { rgb: unsungRgb, opacity: 0.35 },
    nextLineEstimated: { rgb: 'rgb(255,200,100)', opacity: 0.25 },
  }) satisfies Record<string, WordStyle>;

type Styles = ReturnType<typeof buildStyles>;

const unsungStyle = (styles: Styles, word: Word): WordStyle =>
  word.estimated === true ? styles.unsungEstimated : styles.unsung;

const nextLineStyle = (styles: Styles, word: Word): WordStyle =>
  word.estimated === true ? styles.nextLineEstimated : styles.nextLine;

/** Halfway between two `rgb(r,g,b)` colors: the look of a line both singers sing together. */
function mixRgb(from: string, to: string): string {
  const fm = from.match(/\d+/g);
  const tm = to.match(/\d+/g);
  if (fm === null || tm === null) {
    return from;
  }

  return `rgb(${[0, 1, 2].map((i) => Math.round((+fm[i] + +tm[i]) / 2)).join(',')})`;
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function interpolateStyle(from: WordStyle, to: WordStyle, t: number): WordStyle {
  const p = Math.max(0, Math.min(1, t));
  if (from.rgb === to.rgb) {
    return { rgb: to.rgb, opacity: lerp(from.opacity, to.opacity, p) };
  }
  const fm = from.rgb.match(/\d+/g);
  const tm = to.rgb.match(/\d+/g);
  if (fm === null || tm === null) {
    return to;
  }
  const r = Math.round(lerp(+fm[0], +tm[0], p));
  const g = Math.round(lerp(+fm[1], +tm[1], p));
  const b = Math.round(lerp(+fm[2], +tm[2], p));
  return {
    rgb: `rgb(${r},${g},${b})`,
    opacity: lerp(from.opacity, to.opacity, p),
  };
}

// --- Per-frame DOM updates (called via rAF subscriber, no React re-renders) ---

function computeWordStyle(styles: Styles, word: Word, time: number, isActive: boolean): WordStyle {
  const base = unsungStyle(styles, word);
  if (!isActive) {
    return base;
  }

  const wStart = word.start - WORD_HIGHLIGHT_LEAD;
  const wEnd = word.end - WORD_HIGHLIGHT_LEAD;

  if (time >= wEnd) {
    return styles.sung;
  }
  if (time >= wStart) {
    return interpolateStyle(base, styles.sung, (time - wStart) / (wEnd - wStart));
  }
  return base;
}

function updateWordSpans(
  styles: Styles,
  spans: (HTMLSpanElement | null)[],
  words: Word[],
  playhead: { time: number; isActive: boolean },
) {
  for (let i = 0; i < words.length; i++) {
    const span = spans[i];
    if (!span) {
      continue;
    }
    const s = computeWordStyle(styles, words[i], playhead.time, playhead.isActive);
    span.style.color = s.rgb;
    span.style.opacity = String(s.opacity);
  }
}

function updateCountdown(el: HTMLSpanElement | null, showCountdown: boolean, timeUntil: number) {
  if (!el) {
    return;
  }

  if (showCountdown) {
    el.style.display = '';
    el.textContent = String(Math.ceil(timeUntil));
  } else {
    el.style.display = 'none';
  }
}

// --- Word rendering ---

type WordTokenProps = {
  word: Word;
  hasReading: boolean;
  isLast: boolean;
  readingClass: string;
  refSetter?: (el: HTMLSpanElement | null) => void;
  style: WordStyle;
  textShadow: string;
};

function WordToken({
  word,
  hasReading,
  isLast,
  readingClass,
  refSetter,
  style,
  textShadow,
}: WordTokenProps) {
  return (
    <span
      ref={refSetter}
      className={hasReading ? 'inline-flex flex-col items-center leading-tight' : undefined}
      style={{ color: style.rgb, opacity: style.opacity, textShadow }}
    >
      {hasReading && (
        <span className={`block leading-tight font-medium opacity-80 ${readingClass}`}>
          {word.reading ?? '\u00A0'}
        </span>
      )}
      <span>{word.word}</span>
      {!hasReading && !isLast ? ' ' : ''}
    </span>
  );
}

type LyricsVerticalPosition = NonNullable<AppConfig['lyrics_vertical_position']>;

type LyricsHorizontalPosition = NonNullable<AppConfig['lyrics_horizontal_position']>;

type LyricsRomanizationMode = NonNullable<AppConfig['lyrics_romanization_mode']>;

const verticalClass: Record<LyricsVerticalPosition, string> = {
  bottom: 'top-[8rem] bottom-[calc(2rem+env(safe-area-inset-bottom))] justify-end sm:bottom-[60px]',
  center: 'inset-y-[6rem] justify-center',
  top: 'top-[calc(2rem+env(safe-area-inset-top))] bottom-[10rem] justify-start overflow-visible sm:top-[60px]',
};

const horizontalItemsClass: Record<LyricsHorizontalPosition, string> = {
  left: 'items-start',
  center: 'items-center',
  right: 'items-end',
};

const horizontalTextClass: Record<LyricsHorizontalPosition, string> = {
  left: 'text-left justify-start',
  center: 'text-center justify-center',
  right: 'text-right justify-end',
};

const panelClass = (backdrop: boolean, base: string, backdropClass: string) =>
  cn(base, backdrop && backdropClass);

const COUNTDOWN_CLASS =
  'absolute -top-12 left-2 z-10 flex size-10 items-center justify-center rounded-full bg-black/40 text-[1rem] font-bold text-white sm:-left-9 sm:-top-9';

const lineClass = (
  hasReading: boolean,
  base: string,
  gap: string,
  horizontalPosition: LyricsHorizontalPosition,
) =>
  hasReading
    ? `flex flex-wrap items-end ${horizontalTextClass[horizontalPosition]} ${gap} ${base}`
    : `${horizontalTextClass[horizontalPosition]} ${base}`;

// --- Component ---

const hasReading = (word: Word): boolean => typeof word.reading === 'string' && word.reading !== '';

const wordKey = (word: Word): string => `${word.start}-${word.end}-${word.word}`;

type SegmentVisibility = {
  segment: Segment;
  isActive: boolean;
  bridgeShortGap: boolean;
  showCountdown: boolean;
  showCurrent: boolean;
  showNext: boolean;
  timeUntil: number;
};

const segmentEdges = (segments: readonly Segment[], index: number) => ({
  gapBefore: index === 0 ? segments[index].start : segments[index].start - segments[index - 1].end,
  nextStart: index + 1 < segments.length ? segments[index + 1].start : Infinity,
});

function segmentVisibility(
  segments: readonly Segment[],
  index: number,
  time: number,
): SegmentVisibility {
  const segment = segments[index];
  const { gapBefore, nextStart } = segmentEdges(segments, index);
  const timeUntil = segment.start - time;
  const isActive = time >= segment.start - LYRICS_LEAD && time <= segment.end + SEGMENT_LINGER;
  const showCountdown =
    gapBefore >= GAP_THRESHOLD_SEC && timeUntil > 0 && timeUntil <= BUBBLE_COUNTDOWN_SEC;
  const bridgeShortGap =
    time > segment.end + SEGMENT_LINGER && nextStart - segment.end < GAP_THRESHOLD_SEC;
  const showCurrent = isActive || showCountdown || bridgeShortGap;
  const nextIsContinuous =
    index + 1 < segments.length && nextStart - segment.end < GAP_THRESHOLD_SEC;
  const inLongGap = gapBefore >= GAP_THRESHOLD_SEC && timeUntil > LYRICS_LEAD;
  const showNext = [showCurrent, nextIsContinuous, !inLongGap || showCountdown].every(Boolean);

  return {
    segment,
    isActive,
    bridgeShortGap,
    showCountdown,
    showCurrent,
    showNext,
    timeUntil,
  };
}

type LyricsDisplayProps = {
  segments: Segment[];
  verticalPosition?: LyricsVerticalPosition | null;
  horizontalPosition?: LyricsHorizontalPosition | null;
  scale?: number | null;
  romanizationMode: LyricsRomanizationMode;
  lyricsStyle?: LyricsStyle | null;
};

const lyricPositions = (props: LyricsDisplayProps) => ({
  vertical: props.verticalPosition ?? 'bottom',
  horizontal: props.horizontalPosition ?? 'center',
});

type StyledLyricsProps = LyricsDisplayProps & {
  /** Backing vocal lines, shown on a line of their own above the lead line. */
  backing: BackingSegment[];
  look: ResolvedLyricsStyle;
  styles: Styles;
  duetStyles: Styles;
  bothStyles: Styles;
};

type VoiceStyles = { styles: Styles; duetStyles: Styles; bothStyles: Styles };

/** The colors of whoever sings the line: the lead, the second singer, or both together. */
const stylesFor = (segment: Segment | BackingSegment, voices: VoiceStyles): Styles => {
  const voice = 'singer' in segment ? segment.singer : segment.voice;
  if (voice === 'duet') {
    return voices.duetStyles;
  }

  return voice === 'both' ? voices.bothStyles : voices.styles;
};

type Rendition = { key: string; styles: Styles };

/** A line both singers sing is shown twice: the lead's on top and the second singer's below it. */
const renditionsOf = (line: number, segment: Segment, voices: VoiceStyles): Rendition[] =>
  segment.voice === 'both'
    ? [
        { key: `${line}:lead`, styles: voices.styles },
        { key: `${line}:duet`, styles: voices.duetStyles },
      ]
    : [{ key: String(line), styles: stylesFor(segment, voices) }];

/** The lines shown now, as the keys React renders them with. */
const groupKey = (group: readonly number[]): string => group.join(',');

type PaintInput = {
  segments: readonly Segment[];
  shown: readonly number[];
  time: number;
  voices: VoiceStyles;
  words: Record<string, (HTMLSpanElement | null)[]>;
  lines: Record<string, HTMLParagraphElement | null>;
};

type PaintTargets = {
  container: HTMLDivElement | null;
  next: HTMLDivElement | null;
  countdown: HTMLSpanElement | null;
};

/** Shows or hides the frame around the lines, the next line and the countdown bubble. */
function paintFrame(visibilities: readonly SegmentVisibility[], targets: PaintTargets) {
  const counting = visibilities.find((visibility) => visibility.showCountdown);
  if (targets.container) {
    targets.container.style.display = visibilities.some((visibility) => visibility.showCurrent)
      ? ''
      : 'none';
  }
  if (targets.next) {
    targets.next.style.display = visibilities[visibilities.length - 1].showNext ? '' : 'none';
  }
  updateCountdown(targets.countdown, counting !== undefined, counting?.timeUntil ?? 0);
}

/** Shows or hides the lines of the group and lights their words for this instant. */
function paintLines(input: PaintInput, targets: PaintTargets) {
  const { segments, shown, time, voices } = input;
  const visibilities = shown.map((line) => segmentVisibility(segments, line, time));
  paintFrame(visibilities, targets);
  for (const [position, line] of shown.entries()) {
    const visibility = visibilities[position];
    for (const { key, styles } of renditionsOf(line, visibility.segment, voices)) {
      const paragraph = input.lines[key];
      if (paragraph) {
        paragraph.style.display = visibility.showCurrent ? '' : 'none';
      }
      // Bridged finished lines are past every word's end, so treating them as
      // active keeps the already-sung colors instead of dropping to unsung.
      updateWordSpans(styles, input.words[key] ?? [], visibility.segment.words, {
        time,
        isActive: visibility.isActive || visibility.bridgeShortGap,
      });
    }
  }
}

/** A screen shows its own large countdown, so the bubble would only repeat it. */
function CountdownBubble({ countdownRef }: { countdownRef: RefObject<HTMLSpanElement | null> }) {
  if (isScreenMode()) {
    return null;
  }

  return <span ref={countdownRef} className={COUNTDOWN_CLASS} style={{ display: 'none' }} />;
}

function LyricsDisplayImpl(props: StyledLyricsProps) {
  const { segments, backing, romanizationMode, look, styles, duetStyles, bothStyles } = props;
  const voices = useMemo(
    () => ({ styles, duetStyles, bothStyles }),
    [styles, duetStyles, bothStyles],
  );
  const { vertical, horizontal } = lyricPositions(props);
  const scale = clampPlaybackScale(props.scale);
  const currentFontSize = `clamp(${1.35 * scale}rem, ${7 * scale}svh, ${2.5 * scale}rem)`;
  const nextFontSize = `clamp(${0.9 * scale}rem, ${4.5 * scale}svh, ${1.5 * scale}rem)`;
  const { isPlaying, paused } = usePlaybackTransportState();
  const { subscribe, getCurrentTime } = usePlaybackTransportActions();
  const animate = isPlaying && !paused;

  const [group, setGroup] = useState<number[]>(() => {
    if (segments.length === 0) {
      return [0];
    }
    const index = findCurrentSegment(segments, getCurrentTime(), 0);

    return concurrentLines(segments, index, getCurrentTime());
  });

  const hintRef = useRef(0);
  const renderedKeyRef = useRef(groupKey(group));
  const appliedKeyRef = useRef<string | null>(null);
  const applyRef = useRef<((time: number) => void) | null>(null);
  /** The word spans of each shown line, by the line's index. */
  const wordRefs = useRef<Record<string, (HTMLSpanElement | null)[]>>({});
  const lineRefs = useRef<Record<string, HTMLParagraphElement | null>>({});
  const countdownRef = useRef<HTMLSpanElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const nextContainerRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (segments.length === 0) {
      return undefined;
    }

    let raf = 0;
    let cancelled = false;

    const apply = (time: number) => {
      const index = findCurrentSegment(segments, time, hintRef.current);
      hintRef.current = index;
      const shown = concurrentLines(segments, index, time);
      const key = groupKey(shown);
      if (key !== renderedKeyRef.current) {
        // Wait for React to render the new lines before mutating their visibility.
        setGroup((before) => (groupKey(before) === key ? before : shown));
        return;
      }

      paintLines(
        {
          segments,
          shown,
          time,
          voices,
          words: wordRefs.current,
          lines: lineRefs.current,
        },
        {
          container: containerRef.current,
          next: nextContainerRef.current,
          countdown: countdownRef.current,
        },
      );
      appliedKeyRef.current = key;
    };

    applyRef.current = apply;

    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (applyRef.current === apply) {
        applyRef.current = null;
        appliedKeyRef.current = null;
      }
    };

    apply(getCurrentTime());

    let unsubscribe = () => {};
    if (animate) {
      const loop = () => {
        if (cancelled) {
          return;
        }
        apply(getCurrentTime());
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    } else {
      unsubscribe = subscribe((time) => apply(time));
    }

    return () => {
      cleanup();
      unsubscribe();
    };
  }, [segments, subscribe, getCurrentTime, animate, voices]);

  // Synchronize visibility with the committed lines before paint.
  const key = groupKey(group);
  useLayoutEffect(() => {
    renderedKeyRef.current = key;
    if (appliedKeyRef.current !== key) {
      applyRef.current?.(getCurrentTime());
    }
  }, [key, getCurrentTime]);

  if (segments.length === 0) {
    return null;
  }

  const rows = group.flatMap((line) =>
    renditionsOf(line, segments[line], voices).map(({ key: rendition, styles: rowStyles }) => ({
      key: rendition,
      rowStyles,
      segment: segments[line],
    })),
  );
  const afterLine = Math.max(...group) + 1;
  const nextSeg = afterLine < segments.length ? segments[afterLine] : null;

  const readingDisabled = romanizationMode === 'disabled';
  const nextHasReading = !readingDisabled && (nextSeg?.words.some(hasReading) ?? false);

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0 z-10 flex flex-col gap-2 overflow-hidden px-3 sm:px-10',
        verticalClass[vertical],
        horizontalItemsClass[horizontal],
      )}
    >
      {/* The backing vocals sit outside the flow, so they never move the lines that are sung. */}
      <div className={cn('relative flex w-full flex-col gap-2', horizontalItemsClass[horizontal])}>
        {backing.length > 0 && (
          <div
            className={cn(
              'absolute inset-x-0 flex flex-col',
              vertical === 'top' ? 'top-full mt-2' : 'bottom-full mb-2',
              horizontalItemsClass[horizontal],
            )}
          >
            <BackingLine
              segments={backing}
              look={look}
              voices={voices}
              fontSize={nextFontSize}
              horizontal={horizontal}
            />
          </div>
        )}
        <div
          ref={containerRef}
          className={cn(
            panelClass(
              look.backdrop,
              'relative flex max-w-full flex-col gap-1 rounded-lg px-3 py-2 sm:px-5 sm:py-2.5',
              'bg-black/40',
            ),
            horizontalItemsClass[horizontal],
          )}
          style={{ display: 'none' }}
        >
          <CountdownBubble countdownRef={countdownRef} />
          {rows.map(({ key: rowKey, rowStyles, segment }) => {
            const lineHasReading = !readingDisabled && segment.words.some(hasReading);

            return (
              segment.words.length > 0 && (
                <p
                  key={rowKey}
                  ref={(el) => {
                    lineRefs.current[rowKey] = el;
                  }}
                  className={cn(
                    lineClass(
                      lineHasReading,
                      'leading-tight font-bold',
                      'gap-x-3 gap-y-1',
                      horizontal,
                    ),
                    look.transitionClass,
                  )}
                  style={{ fontSize: currentFontSize, fontFamily: look.fontFamily }}
                >
                  {segment.words.map((word, wi) => (
                    <WordToken
                      key={wordKey(word)}
                      word={word}
                      hasReading={lineHasReading}
                      isLast={wi === segment.words.length - 1}
                      readingClass="text-[0.4em]"
                      refSetter={(el) => {
                        const spans = (wordRefs.current[rowKey] ??= []);
                        spans[wi] = el;
                      }}
                      style={rowStyles.unsung}
                      textShadow={look.textShadow}
                    />
                  ))}
                </p>
              )
            );
          })}
        </div>

        {nextSeg && (
          <div
            ref={nextContainerRef}
            className={panelClass(
              look.backdrop,
              'max-w-full rounded-md px-3 py-1.5 sm:px-4',
              'bg-black/25',
            )}
            style={{ display: 'none' }}
          >
            {renditionsOf(afterLine, nextSeg, voices).map(
              ({ key: rendition, styles: nextStyles }) => (
                <p
                  key={rendition}
                  className={lineClass(
                    nextHasReading,
                    'leading-tight',
                    'gap-x-2 gap-y-0.5',
                    horizontal,
                  )}
                  style={{ fontSize: nextFontSize, fontFamily: look.fontFamily }}
                >
                  {nextSeg.words.map((word, wi) => (
                    <WordToken
                      key={wordKey(word)}
                      word={word}
                      hasReading={nextHasReading}
                      isLast={wi === nextSeg.words.length - 1}
                      readingClass="text-[0.467em]"
                      style={nextLineStyle(nextStyles, word)}
                      textShadow={look.textShadow}
                    />
                  ))}
                </p>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

type BackingLineProps = {
  segments: BackingSegment[];
  look: ResolvedLyricsStyle;
  voices: VoiceStyles;
  fontSize: string;
  horizontal: LyricsHorizontalPosition;
};

const activeBacking = (segments: readonly Segment[], time: number): number =>
  segments.findIndex(
    (segment) => time >= segment.start - LYRICS_LEAD && time <= segment.end + SEGMENT_LINGER,
  );

/** The backing vocal being sung, small and in italics above the lead line, lit word by word. */
function BackingLine({ segments, look, voices, fontSize, horizontal }: BackingLineProps) {
  const { isPlaying, paused } = usePlaybackTransportState();
  const { subscribe, getCurrentTime } = usePlaybackTransportActions();
  const animate = isPlaying && !paused;
  const [index, setIndex] = useState(-1);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const indexRef = useRef(-1);

  useLayoutEffect(() => {
    let raf = 0;
    let cancelled = false;
    const apply = (time: number) => {
      const next = activeBacking(segments, time);
      if (next !== indexRef.current) {
        indexRef.current = next;
        setIndex(next);
        return;
      }
      const segment = next < 0 ? undefined : segments[next];
      if (segment) {
        updateWordSpans(stylesFor(segment, voices), wordRefs.current, segment.words, {
          time,
          isActive: true,
        });
      }
    };
    apply(getCurrentTime());
    let unsubscribe = () => {};
    if (animate) {
      const loop = () => {
        if (cancelled) {
          return;
        }
        apply(getCurrentTime());
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    } else {
      unsubscribe = subscribe((time) => apply(time));
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      unsubscribe();
    };
  }, [segments, voices, subscribe, getCurrentTime, animate]);

  // Light the words of a newly shown line right away, before the next frame.
  useLayoutEffect(() => {
    const segment = index < 0 ? undefined : segments[index];
    if (segment) {
      updateWordSpans(stylesFor(segment, voices), wordRefs.current, segment.words, {
        time: getCurrentTime(),
        isActive: true,
      });
    }
  }, [index, segments, voices, getCurrentTime]);

  const segment = index < 0 ? undefined : segments[index];
  if (segment === undefined || segment.words.length === 0) {
    return null;
  }

  return (
    <div
      className={panelClass(
        look.backdrop,
        'max-w-full rounded-md px-3 py-1 sm:px-4',
        'bg-black/25',
      )}
    >
      <p
        key={index}
        className={cn(
          'leading-tight font-medium italic',
          horizontalTextClass[horizontal],
          look.transitionClass,
        )}
        style={{ fontSize, fontFamily: look.fontFamily }}
      >
        {segment.words.map((word, wi) => (
          <WordToken
            key={wordKey(word)}
            word={word}
            hasReading={false}
            isLast={wi === segment.words.length - 1}
            readingClass=""
            refSetter={(el) => {
              wordRefs.current[wi] = el;
            }}
            style={stylesFor(segment, voices).unsung}
            textShadow={look.textShadow}
          />
        ))}
      </p>
    </div>
  );
}

function LyricsDisplayStyled(props: LyricsDisplayProps) {
  const look = resolveLyricsStyle(props.lyricsStyle);
  const styles = buildStyles(look.sungRgb, look.unsungRgb);
  const duetStyles = buildStyles(DUET_SUNG_RGB, DUET_UNSUNG_RGB);
  const bothStyles = buildStyles(
    mixRgb(look.sungRgb, DUET_SUNG_RGB),
    mixRgb(look.unsungRgb, DUET_UNSUNG_RGB),
  );
  const { main, backing } = useMemo(() => splitVoices(props.segments), [props.segments]);
  return (
    <LyricsDisplayImpl
      {...props}
      segments={main}
      backing={backing}
      look={look}
      styles={styles}
      duetStyles={duetStyles}
      bothStyles={bothStyles}
    />
  );
}

export const LyricsDisplay = memo(LyricsDisplayStyled);
