import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { PEAKS_PER_SECOND, type Engine } from './engine';
import { laneOf, MIN_WORD, type Lane } from './lyrics-edit';
import type { Times } from './lyrics-groups';
import { nearest, snapTargets, SNAP_PIXELS } from './snap';
import type { Transcript } from './types';
import type { SelectMode } from './use-selection';

const LANE_HEIGHT = 28;
const LANE_ORDER: Lane[] = ['lead', 'duet', 'backing'];
const LANE_LABEL: Record<Lane, string> = { lead: 'Principal', duet: 'Dueto', backing: 'Apoio' };
const WAVE_HEIGHT = 64;
const RULER_HEIGHT = 22;
const EDGE = 7;
const SCRUB_EDGE = 40;
const SCRUB_SCROLL = 24;

type Drag = {
  mode: 'move' | 'start' | 'end';
  origin: number;
  ids: number[];
  base: Map<number, Times>;
  spanStart: number;
  spanEnd: number;
  clicked: number;
  targets: number[];
  moved: boolean;
};

type Props = {
  engine: Engine | null;
  peaks: Float32Array;
  onsets: number[];
  transcript: Transcript;
  group: number[];
  snap: boolean;
  zoom: number;
  onSelect: (id: number, mode: SelectMode) => void;
  onApplyTimes: (updates: Map<number, Times>) => void;
  onGestureStart: () => void;
  onSeek: (seconds: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
};

/** The edges grab to resize; on a narrow block they shrink so its middle still moves it. */
function dragMode(offset: number, width: number): Drag['mode'] {
  const edge = Math.min(EDGE, width / 3);
  if (offset <= edge) {
    return 'start';
  }
  return offset >= width - edge ? 'end' : 'move';
}

type Moved = { updates: Map<number, Times>; guide: number | null };

/** Scales every dragged word's time around `anchor` by `factor`. */
function scaled(drag: Drag, anchor: number, factor: number): Map<number, Times> {
  const updates = new Map<number, Times>();
  for (const [id, times] of drag.base) {
    updates.set(id, {
      start: anchor + (times.start - anchor) * factor,
      end: anchor + (times.end - anchor) * factor,
    });
  }
  return updates;
}

type Snapper = (value: number) => number | null;

function moveBlocks(drag: Drag, delta: number, snapTo: Snapper): Moved {
  let shift = Math.max(delta, -drag.spanStart);
  const front = snapTo(drag.spanStart + shift);
  const back = snapTo(drag.spanEnd + shift);
  const pulls = [
    front === null ? null : front - drag.spanStart - shift,
    back === null ? null : back - drag.spanEnd - shift,
  ]
    .filter((pull): pull is number => pull !== null)
    .toSorted((a, b) => Math.abs(a) - Math.abs(b));
  shift = Math.max(shift + (pulls[0] ?? 0), -drag.spanStart);
  const updates = new Map<number, Times>();
  for (const [id, times] of drag.base) {
    updates.set(id, { start: times.start + shift, end: times.end + shift });
  }
  return { updates, guide: pulls.length > 0 ? drag.spanStart + shift : null };
}

/** Whether the dragged block carries the edge of a multi-selection, which then stretches as a whole. */
function carriesEdge(drag: Drag): boolean {
  const own = drag.base.get(drag.clicked);
  if (drag.ids.length < 2 || own === undefined) {
    return false;
  }
  return drag.mode === 'end' ? own.end === drag.spanEnd : own.start === drag.spanStart;
}

function stretchEnd(drag: Drag, delta: number, snapTo: Snapper): Moved {
  const own = drag.base.get(drag.clicked) ?? { start: 0, end: 0 };
  const group = carriesEdge(drag);
  const wanted = (group ? drag.spanEnd : own.end) + delta;
  const target = snapTo(wanted);
  const edge = target ?? wanted;
  if (group) {
    const end = Math.max(edge, drag.spanStart + MIN_WORD);
    return {
      updates: scaled(
        drag,
        drag.spanStart,
        (end - drag.spanStart) / (drag.spanEnd - drag.spanStart),
      ),
      guide: target,
    };
  }
  const updates = new Map([
    [drag.clicked, { start: own.start, end: Math.max(edge, own.start + MIN_WORD) }],
  ]);
  return { updates, guide: target };
}

function stretchStart(drag: Drag, delta: number, snapTo: Snapper): Moved {
  const own = drag.base.get(drag.clicked) ?? { start: 0, end: 0 };
  const group = carriesEdge(drag);
  const wanted = (group ? drag.spanStart : own.start) + delta;
  const target = snapTo(wanted);
  const edge = Math.max(0, target ?? wanted);
  if (group) {
    const start = Math.min(edge, drag.spanEnd - MIN_WORD);
    return {
      updates: scaled(drag, drag.spanEnd, (drag.spanEnd - start) / (drag.spanEnd - drag.spanStart)),
      guide: target,
    };
  }
  const updates = new Map([
    [drag.clicked, { start: Math.min(edge, own.end - MIN_WORD), end: own.end }],
  ]);
  return { updates, guide: target };
}

/** Every dragged word's new time for a pointer `delta` seconds from where the drag began. */
function dragged(drag: Drag, delta: number, threshold: number | null): Moved {
  const snapTo: Snapper = (value) =>
    threshold === null ? null : nearest(value, drag.targets, threshold);
  if (drag.mode === 'move') {
    return moveBlocks(drag, delta, snapTo);
  }
  return drag.mode === 'end' ? stretchEnd(drag, delta, snapTo) : stretchStart(drag, delta, snapTo);
}

/** The state of a drag that starts on block `id`, with everything it can snap to. */
function startDrag(
  props: {
    transcript: Transcript;
    ids: number[];
    clicked: number;
    mode: Drag['mode'];
    origin: number;
  },
  playhead: number,
  onsets: number[],
): Drag {
  const { transcript, ids, clicked, mode, origin } = props;
  const base = new Map<number, Times>();
  for (const segment of transcript.segments) {
    for (const word of segment.words) {
      if (ids.includes(word.id)) {
        base.set(word.id, { start: word.start, end: word.end });
      }
    }
  }
  const times = [...base.values()];
  return {
    mode,
    origin,
    ids,
    base,
    spanStart: Math.min(...times.map((t) => t.start)),
    spanEnd: Math.max(...times.map((t) => t.end)),
    clicked,
    targets: snapTargets(transcript, new Set(ids), playhead, onsets),
    moved: false,
  };
}

function Waveform({ peaks, zoom }: { peaks: Float32Array; zoom: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.ceil((peaks.length / PEAKS_PER_SECOND) * zoom);

  useEffect(() => {
    const el = canvas.current;
    const context = el?.getContext('2d');
    if (el === null || context === null || context === undefined) {
      return;
    }
    context.clearRect(0, 0, el.width, el.height);
    context.fillStyle = 'rgba(122, 162, 255, 0.55)';
    const middle = WAVE_HEIGHT / 2;
    for (let x = 0; x < width; x += 1) {
      const from = Math.floor((x / zoom) * PEAKS_PER_SECOND);
      const to = Math.max(from + 1, Math.floor(((x + 1) / zoom) * PEAKS_PER_SECOND));
      let peak = 0;
      for (let i = from; i < to; i += 1) {
        peak = Math.max(peak, peaks[i] ?? 0);
      }
      const half = Math.max(1, peak * middle);
      context.fillRect(x, middle - half, 1, half * 2);
    }
  }, [peaks, zoom, width]);

  return <canvas ref={canvas} width={width} height={WAVE_HEIGHT} className="wave" />;
}

function rulerStep(zoom: number): number {
  if (zoom >= 60) {
    return 1;
  }
  return zoom >= 25 ? 5 : 10;
}

function Ruler({ seconds, zoom }: { seconds: number; zoom: number }) {
  const step = rulerStep(zoom);
  const marks = Array.from({ length: Math.floor(seconds / step) + 1 }, (_, i) => i * step);
  return (
    <div className="ruler" style={{ height: RULER_HEIGHT }}>
      {marks.map((mark) => (
        <span key={mark} style={{ left: mark * zoom }}>
          {Math.floor(mark / 60)}:{String(mark % 60).padStart(2, '0')}
        </span>
      ))}
    </div>
  );
}

/** Words as blocks on a time axis, like clips in a video editor: drag to move, drag an edge to resize. */
export function Timeline({
  engine,
  peaks,
  onsets,
  transcript,
  group,
  snap,
  zoom,
  onSelect,
  onApplyTimes,
  onGestureStart,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guide, setGuide] = useState<number | null>(null);
  const seconds =
    Math.max(engine?.duration ?? 0, ...transcript.segments.map((segment) => segment.end)) + 2;

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const x = (engine?.position() ?? 0) * zoom;
      if (playhead.current !== null) {
        playhead.current.style.transform = `translateX(${x}px)`;
      }
      const view = scroller.current;
      if (
        view !== null &&
        engine?.playing === true &&
        (x < view.scrollLeft || x > view.scrollLeft + view.clientWidth - 40)
      ) {
        view.scrollLeft = Math.max(0, x - view.clientWidth * 0.25);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [engine, zoom]);

  const seekAt = (event: ReactPointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(Math.max(0, (event.clientX - box.left) / zoom));
  };

  // Holding the ruler or waveform and moving drags the playhead like a slider; the music resumes on release.
  const scrubbing = useRef(false);
  const startScrub = (event: ReactPointerEvent<HTMLElement>) => {
    scrubbing.current = true;
    onScrubStart();
    seekAt(event);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveScrub = (event: ReactPointerEvent<HTMLElement>) => {
    if (!scrubbing.current) {
      return;
    }
    const view = scroller.current;
    if (view !== null) {
      const edge = view.getBoundingClientRect();
      if (event.clientX < edge.left + SCRUB_EDGE) {
        view.scrollLeft -= SCRUB_SCROLL;
      } else if (event.clientX > edge.right - SCRUB_EDGE) {
        view.scrollLeft += SCRUB_SCROLL;
      }
    }
    seekAt(event);
  };
  const endScrub = () => {
    if (scrubbing.current) {
      scrubbing.current = false;
      onScrubEnd();
    }
  };

  const begin = (event: ReactPointerEvent<HTMLDivElement>, id: number) => {
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      onSelect(id, event.shiftKey ? 'range' : 'toggle');
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    if (!group.includes(id)) {
      onSelect(id, 'single');
    }
    drag.current = startDrag(
      {
        transcript,
        ids: group.includes(id) ? group : [id],
        clicked: id,
        mode: dragMode(event.clientX - box.left, box.width),
        origin: event.clientX,
      },
      engine?.position() ?? 0,
      onsets,
    );
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (active === null) {
      return;
    }
    if (!active.moved) {
      active.moved = true;
      onGestureStart();
    }
    const threshold = snap && !event.altKey ? SNAP_PIXELS / zoom : null;
    const result = dragged(active, (event.clientX - active.origin) / zoom, threshold);
    onApplyTimes(result.updates);
    setGuide(result.guide);
  };

  const end = () => {
    const active = drag.current;
    drag.current = null;
    setGuide(null);
    // A plain click on one block of a selected group narrows the selection to it.
    if (active !== null && !active.moved && active.ids.length > 1) {
      onSelect(active.clicked, 'single');
    }
  };

  return (
    <div className="timeline" ref={scroller}>
      <div className="canvas" style={{ width: seconds * zoom }}>
        <div
          onPointerDown={startScrub}
          onPointerMove={moveScrub}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
        >
          <Ruler seconds={seconds} zoom={zoom} />
          <Waveform peaks={peaks} zoom={zoom} />
        </div>
        <div className="lanes" style={{ height: LANE_HEIGHT * LANE_ORDER.length + 8 }}>
          {LANE_ORDER.map((lane) => (
            <div key={lane} className="lane-label" style={{ height: LANE_HEIGHT }}>
              {LANE_LABEL[lane]}
            </div>
          ))}
          {transcript.segments.flatMap((segment) =>
            segment.words.map((word) => {
              const lane = laneOf(segment);
              const chosen = group.includes(word.id);
              return (
                <div
                  key={word.id}
                  className={chosen ? `clip ${lane} selected` : `clip ${lane}`}
                  style={{
                    left: word.start * zoom,
                    width: Math.max(4, (word.end - word.start) * zoom),
                    top: 4 + LANE_ORDER.indexOf(lane) * LANE_HEIGHT,
                    height: LANE_HEIGHT - 4,
                  }}
                  title={word.word}
                  onPointerDown={(event) => begin(event, word.id)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                >
                  <span>{word.word}</span>
                </div>
              );
            }),
          )}
          {guide === null ? null : <div className="guide" style={{ left: guide * zoom }} />}
        </div>
        <div className="playhead" ref={playhead} />
      </div>
    </div>
  );
}
