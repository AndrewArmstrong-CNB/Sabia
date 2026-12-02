import { useEffect, useRef, useState } from 'react';

import type { Engine } from './engine';
import { lineAt } from './lyrics-edit';
import type { Segment } from './types';

const fraction = (position: number, start: number, end: number): number =>
  Math.min(1, Math.max(0, (position - start) / Math.max(end - start, 0.001)));

/** Two rolling lines, the way the TV shows them; the sung part fills in word by word. */
export function LyricsView({ engine, segments }: { engine: Engine | null; segments: Segment[] }) {
  const [index, setIndex] = useState(-1);
  const words = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const position = engine?.position() ?? 0;
      const line = lineAt(segments, position);
      setIndex(line);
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
  }, [engine, segments]);

  const current: Segment | undefined = segments[Math.max(index, 0)];
  const next: Segment | undefined = segments[Math.max(index, 0) + 1];

  return (
    <div className="lyrics">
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
