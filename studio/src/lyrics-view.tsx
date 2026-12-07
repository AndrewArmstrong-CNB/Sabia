import { useEffect, useMemo, useRef, useState } from 'react';

import type { Engine } from './engine';
import { laneOf, lineAt } from './lyrics-edit';
import type { Segment } from './types';

const fraction = (position: number, start: number, end: number): number =>
  Math.min(1, Math.max(0, (position - start) / Math.max(end - start, 0.001)));

/** Two rolling lines, the way the TV shows them; the sung part fills in word by word. */
export function LyricsView({
  engine,
  segments: all,
}: {
  engine: Engine | null;
  segments: Segment[];
}) {
  // Backing vocals sing over the lead, so they get a line of their own above it.
  const segments = useMemo(() => all.filter((segment) => laneOf(segment) !== 'backing'), [all]);
  const backing = useMemo(() => all.filter((segment) => laneOf(segment) === 'backing'), [all]);
  const [index, setIndex] = useState(-1);
  const [backingText, setBackingText] = useState('');
  const words = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const position = engine?.position() ?? 0;
      const line = lineAt(segments, position);
      setIndex(line);
      setBackingText(
        backing.find((segment) => position >= segment.start - 0.15 && position <= segment.end + 0.5)
          ?.text ?? '',
      );
      segments[line]?.words.forEach((word, at) => {
        words.current[at]?.style.setProperty(
          '--fill',
          `${fraction(position, word.start, word.end) * 100}%`,
        );
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine, segments, backing]);

  const current: Segment | undefined = segments[Math.max(index, 0)];
  const next: Segment | undefined = segments[Math.max(index, 0) + 1];

  return (
    <div className="lyrics">
      <p className="line backing">{backingText === '' ? ' ' : backingText}</p>
      <p
        className={current?.voice === 'duet' ? 'line current duet' : 'line current'}
        key={Math.max(index, 0)}
      >
        {current?.words.map((word, at) => (
          <span
            key={`${word.start}-${word.word}`}
            className="word"
            ref={(el) => {
              words.current[at] = el;
            }}
          >
            {word.word}{' '}
          </span>
        ))}
      </p>
      <p className={next?.voice === 'duet' ? 'line next duet' : 'line next'}>{next?.text ?? ' '}</p>
    </div>
  );
}
