import { useRef, useState } from 'react';

import type { Transcript } from './types';

const LIMIT = 100;
const GROUP_MS = 1000;

type Stacks = { past: Transcript[]; future: Transcript[] };

/**
 * Undo and redo for the lyrics. `record` is called right before an edit; edits
 * with the same key in quick succession (typing, a drag) count as one step.
 */
export function useHistory(transcript: Transcript, setTranscript: (next: Transcript) => void) {
  const [stacks, setStacks] = useState<Stacks>({ past: [], future: [] });
  const last = useRef({ key: '', at: 0 });

  const record = (key = '', windowMs = GROUP_MS) => {
    const now = Date.now();
    if (key !== '' && last.current.key === key && now - last.current.at < windowMs) {
      last.current.at = now;
      return;
    }
    last.current = { key, at: now };
    setStacks((before) => ({ past: [...before.past, transcript].slice(-LIMIT), future: [] }));
  };

  const undo = () => {
    const previous = stacks.past.at(-1);
    if (previous === undefined) {
      return;
    }
    last.current = { key: '', at: 0 };
    setStacks({ past: stacks.past.slice(0, -1), future: [...stacks.future, transcript] });
    setTranscript(previous);
  };

  const redo = () => {
    const next = stacks.future.at(-1);
    if (next === undefined) {
      return;
    }
    last.current = { key: '', at: 0 };
    setStacks({ past: [...stacks.past, transcript], future: stacks.future.slice(0, -1) });
    setTranscript(next);
  };

  return {
    record,
    undo,
    redo,
    canUndo: stacks.past.length > 0,
    canRedo: stacks.future.length > 0,
  };
}
