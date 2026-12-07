import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';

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
  findCurrentSegment,
  GAP_THRESHOLD_SEC,
  LYRICS_LEAD,
  SEGMENT_LINGER,
  WORD_HIGHLIGHT_LEAD,
} from '@/features/playback/utils/lyrics-gap';
import { splitVoices } from '@/features/playback/utils/lyrics-voice';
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
  backing: Segment[];
  look: ResolvedLyricsStyle;
  styles: Styles;
  duetStyles: Styles;
};

const stylesFor = (segment: Segment, styles: Styles, duetStyles: Styles): Styles =>
  segment.voice === 'duet' ? duetStyles : styles;

function LyricsDisplayImpl(props: StyledLyricsProps) {
  const { segments, backing, romanizationMode, look, styles, duetStyles } = props;
  const { vertical, horizontal } = lyricPositions(props);
  const scale = clampPlaybackScale(props.scale);
  const currentFontSize = `clamp(${1.35 * scale}rem, ${7 * scale}svh, ${2.5 * scale}rem)`;
  const nextFontSize = `clamp(${0.9 * scale}rem, ${4.5 * scale}svh, ${1.5 * scale}rem)`;
  const { isPlaying, paused } = usePlaybackTransportState();
  const { subscribe, getCurrentTime } = usePlaybackTransportActions();
  const animate = isPlaying && !paused;

  const [segIdx, setSegIdx] = useState(() =>
    segments.length === 0 ? 0 : findCurrentSegment(segments, getCurrentTime(), 0),
  );

  const hintRef = useRef(0);
  const renderedIdxRef = useRef(segIdx);
  const appliedIdxRef = useRef<number | null>(null);
  const applyRef = useRef<((time: number) => void) | null>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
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
      const idx = findCurrentSegment(segments, time, hintRef.current);
      if (idx !== hintRef.current) {
        hintRef.current = idx;
        setSegIdx(idx);
      }

      // Wait for React to render the new segment before mutating its visibility.
      if (idx !== renderedIdxRef.current) {
        return;
      }

      const visibility = segmentVisibility(segments, idx, time);

      if (containerRef.current) {
        containerRef.current.style.display = visibility.showCurrent ? '' : 'none';
      }
      if (nextContainerRef.current) {
        nextContainerRef.current.style.display = visibility.showNext ? '' : 'none';
      }

      updateCountdown(countdownRef.current, visibility.showCountdown, visibility.timeUntil);
      // Bridged finished lines are past every word's end, so treating them as
      // active keeps the already-sung colors instead of dropping to unsung.
      updateWordSpans(
        stylesFor(visibility.segment, styles, duetStyles),
        wordRefs.current,
        visibility.segment.words,
        {
          time,
          isActive: visibility.isActive || visibility.bridgeShortGap,
        },
      );
      appliedIdxRef.current = idx;
    };

    applyRef.current = apply;

    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (applyRef.current === apply) {
        applyRef.current = null;
        appliedIdxRef.current = null;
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
  }, [segments, subscribe, getCurrentTime, animate, styles, duetStyles]);

  // Synchronize visibility with the committed segment before paint.
  useLayoutEffect(() => {
    renderedIdxRef.current = segIdx;
    if (appliedIdxRef.current !== segIdx) {
      applyRef.current?.(getCurrentTime());
    }
  }, [segIdx, getCurrentTime]);

  if (segments.length === 0) {
    return null;
  }

  const seg = segments[segIdx];
  const nextSeg = segIdx + 1 < segments.length ? segments[segIdx + 1] : null;

  const readingDisabled = romanizationMode === 'disabled';
  const segHasReading = !readingDisabled && seg.words.some(hasReading);
  const nextHasReading = !readingDisabled && (nextSeg?.words.some(hasReading) ?? false);

  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0 z-10 flex flex-col gap-2 overflow-hidden px-3 sm:px-10',
        verticalClass[vertical],
        horizontalItemsClass[horizontal],
      )}
    >
      {backing.length > 0 && (
        <BackingLine
          segments={backing}
          look={look}
          styles={styles}
          fontSize={nextFontSize}
          horizontal={horizontal}
        />
      )}
      <div
        ref={containerRef}
        className={panelClass(
          look.backdrop,
          'relative max-w-full rounded-lg px-3 py-2 sm:px-5 sm:py-2.5',
          'bg-black/40',
        )}
        style={{ display: 'none' }}
      >
        <span ref={countdownRef} className={COUNTDOWN_CLASS} style={{ display: 'none' }} />
        {seg.words.length > 0 && (
          <p
            key={segIdx}
            className={cn(
              lineClass(segHasReading, 'leading-tight font-bold', 'gap-x-3 gap-y-1', horizontal),
              look.transitionClass,
            )}
            style={{ fontSize: currentFontSize, fontFamily: look.fontFamily }}
          >
            {seg.words.map((word, wi) => (
              <WordToken
                key={wordKey(word)}
                word={word}
                hasReading={segHasReading}
                isLast={wi === seg.words.length - 1}
                readingClass="text-[0.4em]"
                refSetter={(el) => {
                  wordRefs.current[wi] = el;
                }}
                style={stylesFor(seg, styles, duetStyles).unsung}
                textShadow={look.textShadow}
              />
            ))}
          </p>
        )}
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
          <p
            className={lineClass(nextHasReading, 'leading-tight', 'gap-x-2 gap-y-0.5', horizontal)}
            style={{ fontSize: nextFontSize, fontFamily: look.fontFamily }}
          >
            {nextSeg.words.map((word, wi) => (
              <WordToken
                key={wordKey(word)}
                word={word}
                hasReading={nextHasReading}
                isLast={wi === nextSeg.words.length - 1}
                readingClass="text-[0.467em]"
                style={nextLineStyle(stylesFor(nextSeg, styles, duetStyles), word)}
                textShadow={look.textShadow}
              />
            ))}
          </p>
        </div>
      )}
    </div>
  );
}

type BackingLineProps = {
  segments: Segment[];
  look: ResolvedLyricsStyle;
  styles: Styles;
  fontSize: string;
  horizontal: LyricsHorizontalPosition;
};

const activeBacking = (segments: readonly Segment[], time: number): number =>
  segments.findIndex(
    (segment) => time >= segment.start - LYRICS_LEAD && time <= segment.end + SEGMENT_LINGER,
  );

/** The backing vocal being sung, small and in italics above the lead line, lit word by word. */
function BackingLine({ segments, look, styles, fontSize, horizontal }: BackingLineProps) {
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
        updateWordSpans(styles, wordRefs.current, segment.words, { time, isActive: true });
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
  }, [segments, styles, subscribe, getCurrentTime, animate]);

  // Light the words of a newly shown line right away, before the next frame.
  useLayoutEffect(() => {
    const segment = index < 0 ? undefined : segments[index];
    if (segment) {
      updateWordSpans(styles, wordRefs.current, segment.words, {
        time: getCurrentTime(),
        isActive: true,
      });
    }
  }, [index, segments, styles, getCurrentTime]);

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
            style={styles.unsung}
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
  const { main, backing } = useMemo(() => splitVoices(props.segments), [props.segments]);
  return (
    <LyricsDisplayImpl
      {...props}
      segments={main}
      backing={backing}
      look={look}
      styles={styles}
      duetStyles={duetStyles}
    />
  );
}

export const LyricsDisplay = memo(LyricsDisplayStyled);
