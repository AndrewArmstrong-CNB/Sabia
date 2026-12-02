import { useState } from 'react';

import type { Selection } from './lyrics-edit';
import { locate } from './lyrics-groups';
import type { Transcript } from './types';

export type SelectMode = 'single' | 'toggle' | 'range';

type State = { group: number[]; primary: number | null };

/** The selected words, by id so edits that add or remove words never move the selection. */
export function useSelection(transcript: Transcript) {
  const [state, setState] = useState<State>({ group: [], primary: null });
  const order = transcript.segments.flatMap((segment) => segment.words.map((word) => word.id));
  const present = new Set(order);
  const group = state.group.filter((id) => present.has(id));
  const primary = state.primary !== null && present.has(state.primary) ? state.primary : null;
  const selection: Selection | null = primary === null ? null : locate(transcript, primary);

  const select = (id: number, mode: SelectMode) => {
    if (mode === 'single') {
      setState({ group: [id], primary: id });
    } else if (mode === 'toggle') {
      const has = group.includes(id);
      const next = has ? group.filter((other) => other !== id) : [...group, id];
      setState({ group: next, primary: has ? (next.at(-1) ?? null) : id });
    } else {
      const from = order.indexOf(primary ?? id);
      const to = order.indexOf(id);
      setState({ group: order.slice(Math.min(from, to), Math.max(from, to) + 1), primary: id });
    }
  };

  const setSelection = (at: Selection | null) => {
    const id = at === null ? null : (transcript.segments[at.segment]?.words[at.word]?.id ?? null);
    setState(id === null ? { group: [], primary: null } : { group: [id], primary: id });
  };

  const selectLine = (index: number) => {
    const ids = transcript.segments[index]?.words.map((word) => word.id) ?? [];
    setState({ group: ids, primary: ids[0] ?? null });
  };

  return { group, selection, select, setSelection, selectLine };
}
