import { useEffect, useRef } from 'react';

type Shortcuts = {
  toggle: () => void;
  skip: (seconds: number) => void;
  tap: (() => void) | null;
  release: () => void;
  undo: () => void;
  redo: () => void;
  remove: () => void;
};

const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

/** Cmd/Ctrl+Z undoes, with Shift (or Y) it redoes. */
function history(event: KeyboardEvent, { undo, redo }: Shortcuts) {
  const key = event.key.toLowerCase();
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) {
      redo();
    } else {
      undo();
    }
  } else if (key === 'y') {
    event.preventDefault();
    redo();
  }
}

/** The keys that act on their own: play, jump, mark a word, delete. */
function plain(event: KeyboardEvent, shortcuts: Shortcuts) {
  const { toggle, skip, tap, remove } = shortcuts;
  if (event.code === 'Space') {
    event.preventDefault();
    toggle();
  } else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    skip(event.code === 'ArrowLeft' ? -5 : 5);
  } else if (event.code === 'Enter' && tap !== null && !event.repeat) {
    event.preventDefault();
    tap();
  } else if (event.code === 'Delete' || event.code === 'Backspace') {
    remove();
  }
}

/**
 * Space plays or pauses, the arrows jump 5 seconds, Delete removes the selected
 * words, Enter marks a word while syncing (hold it to stretch the word) and
 * Cmd/Ctrl+Z undoes.
 */
export function useShortcuts(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts);

  useEffect(() => {
    latest.current = shortcuts;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target)) {
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        history(event, latest.current);
      } else {
        plain(event, latest.current);
      }
    };
    const onRelease = (event: KeyboardEvent) => {
      if (event.code === 'Enter') {
        latest.current.release();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onRelease);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onRelease);
    };
  }, []);
}
