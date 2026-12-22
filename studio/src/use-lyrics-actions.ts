import { useRef, useState, type Dispatch, type SetStateAction } from 'react';

import type { Engine } from './engine';
import type { useHistory } from './history';
import {
  addLine,
  addWordAfter,
  editWord,
  fromPlainText,
  nextWord,
  removeLine,
  setLane,
  setLineText,
  setReadings,
  splitBacking,
  shiftAll,
  tapWord,
  withReadings,
  type Lane,
  type Selection,
  type WordChange,
} from './lyrics-edit';
import {
  applyTimes,
  mergeWithNext,
  removeWords,
  splitWord,
  syncRepeats,
  type Repeat,
} from './lyrics-groups';
import type { Transcript } from './types';

/** A word held down for at least this long keeps its end where the key or button was let go. */
const HOLD_SECONDS = 0.15;
const TAP_WINDOW_MS = 8000;
const NUDGE_WINDOW_MS = 1500;

/** The ids of every word in the line whose first word has this id. */
const idsOfFirstWord = (transcript: Transcript, id: number): number[] =>
  transcript.segments
    .find((segment) => segment.words[0]?.id === id)
    ?.words.map((word) => word.id) ?? [];

/** Every way the lyrics can be changed by hand; each one is undoable and marks the song as having unsaved edits. */
export function useLyricsActions({
  engine,
  transcript,
  setTranscript,
  selection,
  group,
  setSelection,
  setDirty,
  history,
}: {
  engine: Engine | null;
  transcript: Transcript;
  setTranscript: Dispatch<SetStateAction<Transcript>>;
  selection: Selection | null;
  group: number[];
  setSelection: (selection: Selection | null) => void;
  setDirty: (dirty: boolean) => void;
  history: ReturnType<typeof useHistory>;
}) {
  const [syncing, setSyncing] = useState(false);
  const [links, setLinks] = useState<Repeat[]>([]);
  const tapped = useRef<{ id: number; at: number } | null>(null);
  const now = () => engine?.position() ?? 0;

  /** Stores the edit; words of linked sections that were touched are copied to the section's other occurrences. */
  const commit = (next: Transcript, touched: number[] = []) => {
    setTranscript(
      links.length > 0 && touched.length > 0 ? syncRepeats(next, links, touched) : next,
    );
    setDirty(true);
  };

  const change = (next: Transcript, key = '', touched: number[] = []) => {
    history.record(key);
    commit(next, touched);
  };

  const idsOfLine = (index: number): number[] =>
    transcript.segments[index]?.words.map((word) => word.id) ?? [];

  const tap = () => {
    const word =
      selection === null
        ? undefined
        : transcript.segments[selection.segment]?.words[selection.word];
    if (selection === null || word === undefined) {
      return;
    }
    history.record('tap', TAP_WINDOW_MS);
    const next = tapWord(transcript, selection, now());
    commit(next, [word.id]);
    tapped.current = { id: word.id, at: now() };
    const following = nextWord(next, selection);
    setSelection(following);
    if (following === null) {
      setSyncing(false);
    }
  };

  /** Letting go of the tap key after a hold sets the word's end there. */
  const release = () => {
    const last = tapped.current;
    tapped.current = null;
    if (last === null || now() - last.at < HOLD_SECONDS) {
      return;
    }
    const word = transcript.segments
      .flatMap((segment) => segment.words)
      .find((w) => w.id === last.id);
    if (word !== undefined) {
      commit(applyTimes(transcript, new Map([[word.id, { start: word.start, end: now() }]])), [
        word.id,
      ]);
    }
  };

  const toggleSync = () => {
    if (!syncing && selection === null && transcript.segments.length > 0) {
      setSelection({ segment: 0, word: 0 });
    }
    setSyncing(!syncing);
  };

  return {
    syncing,
    links,
    /** Makes a repeated section follow its first occurrence now and whenever any occurrence is edited. */
    link: (repeat: Repeat) => {
      history.record();
      const touched = repeat.instances[0]?.flatMap((id) => idsOfFirstWord(transcript, id)) ?? [];
      setLinks((before) => [...before.filter((known) => known.key !== repeat.key), repeat]);
      commit(syncRepeats(transcript, [repeat], touched));
    },
    unlink: (key: string) => setLinks((before) => before.filter((known) => known.key !== key)),
    tap,
    release,
    toggleSync,
    /** Moves the selected words together, never before the start of the song. */
    nudge: (seconds: number) => {
      const words = transcript.segments
        .flatMap((segment) => segment.words)
        .filter((word) => group.includes(word.id));
      if (words.length === 0) {
        return;
      }
      const shift = Math.max(seconds, -Math.min(...words.map((word) => word.start)));
      history.record('nudge', NUDGE_WINDOW_MS);
      commit(
        applyTimes(
          transcript,
          new Map(
            words.map((word) => [word.id, { start: word.start + shift, end: word.end + shift }]),
          ),
        ),
        words.map((word) => word.id),
      );
    },
    /** Moves the whole lyrics and returns the result so a save can follow right away. */
    shiftAll: (seconds: number) => {
      history.record();
      const next = shiftAll(transcript, seconds);
      commit(next);
      return next;
    },
    editSelected: (at: Selection, edit: WordChange) => {
      const id = transcript.segments[at.segment]?.words[at.word]?.id;
      change(editWord(transcript, at, edit), 'edit', id === undefined ? [] : [id]);
    },
    addLine: (text: string) => change(addLine(transcript, text, now())),
    renameLine: (index: number, text: string) =>
      change(setLineText(transcript, index, text), '', idsOfLine(index)),
    /** Applies a text of readings to all the lines at once; returns the lines that did not match their words. */
    setReadings: (text: string): number[] => {
      const { transcript: next, skipped } = setReadings(transcript, text);
      change(next);
      return skipped;
    },
    replaceReadings: (readings: ReadonlyMap<number, string | undefined>) =>
      change(withReadings(transcript, readings)),
    setLane: (index: number, lane: Lane) => change(setLane(transcript, index, lane)),
    splitBacking: () => {
      change(splitBacking(transcript));
      setSelection(null);
    },
    deleteLine: (index: number) => {
      change(removeLine(transcript, index));
      setSelection(null);
    },
    useText: (text: string) => {
      change(fromPlainText(text));
      setSelection({ segment: 0, word: 0 });
      setSyncing(true);
    },
    addWord: () => {
      if (selection !== null) {
        change(addWordAfter(transcript, selection, '…'));
      }
    },
    deleteSelected: () => {
      if (group.length > 0) {
        change(removeWords(transcript, group));
        setSelection(null);
      }
    },
    split: (parts: string[], position: number | null) => {
      if (selection !== null) {
        change(splitWord(transcript, selection, parts, position));
      }
    },
    merge: () => {
      if (selection !== null) {
        change(mergeWithNext(transcript, selection));
      }
    },
  };
}
