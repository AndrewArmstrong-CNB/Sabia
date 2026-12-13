import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call, loadSongs } from './api';
import type { Song } from './types';

const PAGE = 100;
const POLL_MS = 3000;
/** The library answers a count only by listing, so a status is counted up to this many songs. */
const COUNT_LIMIT = 10000;

export const queueSchema = z.object({
  entries: z.record(
    z.string(),
    z.union([
      z.literal('Queued'),
      z.object({ Analyzing: z.number() }),
      z.object({ Failed: z.string() }),
    ]),
  ),
});

export type QueueEntries = z.infer<typeof queueSchema>['entries'];

/** One page of songs for a search and a status filter, with a way to load it again and to get more. */
export function useSongPage(search: string, status: string | null) {
  const [songs, setSongs] = useState<Song[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const page = await loadSongs(search.trim(), 0, PAGE, status);
      setSongs(page.processed);
      setMore(page.processed.length >= PAGE);
      setError('');
    } catch (failure) {
      setError(String(failure));
    }
  }, [search, status]);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 250);
    return () => clearTimeout(timer);
  }, [refresh]);

  const loadMore = async () => {
    const page = await loadSongs(search.trim(), songs.length, PAGE, status);
    setSongs((existing) => [...existing, ...page.processed]);
    setMore(page.processed.length >= PAGE);
  };

  return { songs, more, error, refresh: () => void refresh(), loadMore: () => void loadMore() };
}

/** What the engine is processing, polled; `onSizeChange` runs when songs enter or leave it. */
export function useAnalysisQueue(onSizeChange: () => void): QueueEntries {
  const [queue, setQueue] = useState<QueueEntries>({});
  const size = useRef(0);
  const notify = useRef(onSizeChange);

  useEffect(() => {
    notify.current = onSizeChange;
  });

  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const current = await call('load_analysis_queue', queueSchema);
        if (!live) {
          return;
        }
        setQueue(current.entries);
        const count = Object.keys(current.entries).length;
        if (count !== size.current) {
          size.current = count;
          notify.current();
        }
      } catch {
        // The list still works without the progress.
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  return queue;
}

/** How many songs each status holds, looked up again on demand. */
export function useStatusCounts(statuses: { id: string; status: string | null }[]) {
  const [counts, setCounts] = useState<Partial<Record<string, number>>>({});

  const refresh = useCallback(async () => {
    const entries = await Promise.all(
      statuses.map(async ({ id, status }) => {
        try {
          return [id, (await loadSongs('', 0, COUNT_LIMIT, status)).processed.length] as const;
        } catch {
          return [id, 0] as const;
        }
      }),
    );
    setCounts(Object.fromEntries(entries));
  }, [statuses]);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  return { counts, refresh: () => void refresh() };
}
