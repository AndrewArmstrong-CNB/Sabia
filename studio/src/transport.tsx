import { useEffect, useRef, useState } from 'react';

import type { Engine } from './engine';

const SKIP_SECONDS = 5;

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;

function Volume({ label, engine, track }: { label: string; engine: Engine; track: string }) {
  const [value, setValue] = useState(1);
  return (
    <label className="volume">
      {label}
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={value}
        aria-label={label}
        onChange={(event) => {
          const next = Number(event.target.value);
          setValue(next);
          engine.setVolume(track, next);
        }}
      />
    </label>
  );
}

/** Play/pause, jumps, a seek bar with the running time, and the two stem volumes. */
export function Transport({
  engine,
  playing,
  lineStarts,
  onToggle,
  onEnded,
}: {
  engine: Engine;
  playing: boolean;
  lineStarts: number[];
  onToggle: () => void;
  onEnded: () => void;
}) {
  const bar = useRef<HTMLInputElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);
  const ended = useRef(onEnded);

  useEffect(() => {
    ended.current = onEnded;
  });

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const position = engine.position();
      if (!dragging.current) {
        if (bar.current !== null) {
          bar.current.value = String(position);
        }
        if (label.current !== null) {
          label.current.textContent = clock(position);
        }
      }
      if (engine.playing && position >= engine.duration) {
        engine.pause();
        ended.current();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine]);

  const jump = (seconds: number) => void engine.seek(engine.position() + seconds);
  const toLine = (direction: 1 | -1) => {
    const here = engine.position();
    const target =
      direction === 1
        ? lineStarts.find((start) => start > here + 0.05)
        : lineStarts.findLast((start) => start < here - 0.5);
    void engine.seek(target ?? (direction === 1 ? engine.duration : 0));
  };
  const hasGuide = engine.tracks.some((track) => track.name === 'vocals');

  return (
    <div className="transport">
      <div className="buttons">
        <button
          type="button"
          aria-label="Linha anterior"
          title="Linha anterior"
          onClick={() => toLine(-1)}
        >
          ⏮
        </button>
        <button
          type="button"
          aria-label="Voltar 5 segundos"
          title="Voltar 5 s (←)"
          onClick={() => jump(-SKIP_SECONDS)}
        >
          −5s
        </button>
        <button
          type="button"
          className="primary play"
          aria-label={playing ? 'Pausar' : 'Tocar'}
          title="Tocar/Pausar (Espaço)"
          onClick={onToggle}
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button
          type="button"
          aria-label="Avançar 5 segundos"
          title="Avançar 5 s (→)"
          onClick={() => jump(SKIP_SECONDS)}
        >
          +5s
        </button>
        <button
          type="button"
          aria-label="Próxima linha"
          title="Próxima linha"
          onClick={() => toLine(1)}
        >
          ⏭
        </button>
      </div>
      <span ref={label} className="time">
        0:00.0
      </span>
      <input
        ref={bar}
        className="seek"
        type="range"
        min={0}
        max={engine.duration}
        step={0.05}
        defaultValue={0}
        aria-label="Posição"
        onPointerDown={() => {
          dragging.current = true;
        }}
        onChange={(event) => {
          if (label.current !== null) {
            label.current.textContent = clock(Number(event.target.value));
          }
        }}
        onPointerUp={(event) => {
          dragging.current = false;
          void engine.seek(Number(event.currentTarget.value));
        }}
        onKeyUp={(event) => void engine.seek(Number(event.currentTarget.value))}
      />
      <span className="time muted">{clock(engine.duration)}</span>
      <Volume label={hasGuide ? 'Instrumental' : 'Volume'} engine={engine} track="instrumental" />
      {hasGuide ? <Volume label="Voz guia" engine={engine} track="vocals" /> : null}
    </div>
  );
}
