import { atom, useAtom } from 'jotai';
import { useCallback } from 'react';

import type { Song } from '@/types/Song';

/** Whether the list is in "pick songs" mode, and which songs (by file hash) are picked. */
const selectingAtom = atom(false);
const pickedAtom = atom<ReadonlySet<string>>(new Set<string>());

export const useSongSelection = () => {
  const [selecting, setSelecting] = useAtom(selectingAtom);
  const [picked, setPicked] = useAtom(pickedAtom);

  const toggle = useCallback(
    (song: Song) =>
      setPicked((previous) => {
        const next = new Set(previous);
        if (!next.delete(song.file_hash)) {
          next.add(song.file_hash);
        }
        return next;
      }),
    [setPicked],
  );
  const pickAll = useCallback(
    (songs: readonly Song[]) => setPicked(new Set(songs.map((song) => song.file_hash))),
    [setPicked],
  );
  const clear = useCallback(() => setPicked(new Set<string>()), [setPicked]);
  const start = useCallback(() => setSelecting(true), [setSelecting]);
  const stop = useCallback(() => {
    setSelecting(false);
    setPicked(new Set<string>());
  }, [setSelecting, setPicked]);

  return { selecting, picked, toggle, pickAll, clear, start, stop };
};
