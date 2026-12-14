import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import type { Engine } from './engine';
import { laneOf, lineAt, type Lane } from './lyrics-edit';
import type { Segment, Transcript } from './types';
import type { SelectMode } from './use-selection';

const WAVE_WIDTH = 1600;
const WAVE_HEIGHT = 56;
const LANE_LABEL: Record<Lane, string> = {
  lead: '',
  duet: 'Dueto',
  both: 'Juntos',
  backing: 'Apoio',
};

type Props = {
  engine: Engine | null;
  peaks: Float32Array;
  transcript: Transcript;
  group: number[];
  onSelect: (id: number, mode: SelectMode) => void;
  onSeek: (seconds: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
};

type Active = { line: number; word: number };

const stamp = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;

/** The word being sung at `position` in a line, or -1 before the line's first word. */
const wordAt = (segment: Segment | undefined, position: number): number => {
  let current = -1;
  segment?.words.forEach((word, index) => {
    if (word.start <= position) {
      current = index;
    }
  });
  return current;
};

/** The whole song as one strip: click or hold and move to scrub through it. */
function Overview({
  engine,
  peaks,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: Pick<Props, 'engine' | 'peaks' | 'onSeek' | 'onScrubStart' | 'onScrubEnd'>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const duration = engine?.duration ?? 0;

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context === null || context === undefined) {
      return;
    }
    context.clearRect(0, 0, WAVE_WIDTH, WAVE_HEIGHT);
    context.fillStyle = 'rgba(122, 162, 255, 0.7)';
    const middle = WAVE_HEIGHT / 2;
    for (let x = 0; x < WAVE_WIDTH; x += 1) {
      const from = Math.floor((x / WAVE_WIDTH) * peaks.length);
      const to = Math.max(from + 1, Math.floor(((x + 1) / WAVE_WIDTH) * peaks.length));
      let peak = 0;
      for (let i = from; i < to; i += 1) {
        peak = Math.max(peak, peaks[i] ?? 0);
      }
      const half = Math.max(1, peak * middle);
      context.fillRect(x, middle - half, 1, half * 2);
    }
  }, [peaks]);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      if (playhead.current !== null && duration > 0) {
        playhead.current.style.left = `${((engine?.position() ?? 0) / duration) * 100}%`;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine, duration]);

  const seekAt = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    onSeek(ratio * duration);
  };

  const endScrub = () => {
    if (scrubbing.current) {
      scrubbing.current = false;
      onScrubEnd();
    }
  };

  return (
    <div
      className="overview"
      role="presentation"
      onPointerDown={(event) => {
        scrubbing.current = true;
        onScrubStart();
        seekAt(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (scrubbing.current) {
          seekAt(event);
        }
      }}
      onPointerUp={endScrub}
      onPointerCancel={endScrub}
    >
      <canvas ref={canvas} width={WAVE_WIDTH} height={WAVE_HEIGHT} />
      <div className="overview-head" ref={playhead} />
    </div>
  );
}

const modeOf = (event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): SelectMode => {
  if (event.shiftKey) {
    return 'range';
  }
  return event.metaKey || event.ctrlKey ? 'toggle' : 'single';
};

/** One row per lyric line with a card per word: click selects, double-click plays from the word. */
export function LineBlocks({
  engine,
  peaks,
  transcript,
  group,
  onSelect,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: Props) {
  const [active, setActive] = useState<Active>({ line: -1, word: -1 });
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const segments = transcript.segments;

  useEffect(() => {
    let frame = 0;
    let shown: Active = { line: -1, word: -1 };
    const tick = () => {
      const position = engine?.position() ?? 0;
      const line = lineAt(segments, position);
      const word = wordAt(segments[line], position);
      if (line !== shown.line || word !== shown.word) {
        if (line !== shown.line && engine?.playing === true) {
          rows.current[line]?.scrollIntoView({ block: 'center' });
        }
        shown = { line, word };
        setActive(shown);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine, segments]);

  return (
    <div className="blocks">
      <Overview
        engine={engine}
        peaks={peaks}
        onSeek={onSeek}
        onScrubStart={onScrubStart}
        onScrubEnd={onScrubEnd}
      />
      {segments.length === 0 ? (
        <p className="muted blocks-empty">
          Ainda não há letra. Importe uma letra ou adicione linhas no painel à esquerda.
        </p>
      ) : (
        <div className="rows">
          {segments.map((segment, line) => {
            const lane = laneOf(segment);
            return (
              <div
                key={segment.words[0]?.id ?? `line-${line}`}
                ref={(el) => {
                  rows.current[line] = el;
                }}
                className={active.line === line ? `row ${lane} current` : `row ${lane}`}
              >
                <button
                  type="button"
                  className="row-head"
                  title="Tocar a partir do começo da linha"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSeek(segment.start)}
                >
                  <span>{line + 1}</span>
                  <time>{stamp(segment.start)}</time>
                </button>
                <div className="cards">
                  {LANE_LABEL[lane] === '' ? null : <em className="tag">{LANE_LABEL[lane]}</em>}
                  {segment.words.map((word, at) => {
                    const chosen = group.includes(word.id);
                    const sung = active.line === line && active.word === at;
                    return (
                      <button
                        key={word.id}
                        type="button"
                        className={`card${chosen ? ' selected' : ''}${sung ? ' sung' : ''}`}
                        aria-pressed={chosen}
                        title="Clique para selecionar; duplo clique toca a partir daqui"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={(event) => onSelect(word.id, modeOf(event))}
                        onDoubleClick={() => onSeek(word.start)}
                      >
                        <time>{stamp(word.start)}</time>
                        <span>{word.word}</span>
                        {word.reading === undefined ? null : (
                          <span className="reading">{word.reading}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
