import { useEffect, useState } from 'react';
import { z } from 'zod';

import { call, loadSong } from './api';

const queueSchema = z.object({
  entries: z.record(
    z.string(),
    z.union([
      z.literal('Queued'),
      z.object({ Analyzing: z.number() }),
      z.object({ Failed: z.string() }),
    ]),
  ),
});

type Entry = z.infer<typeof queueSchema>['entries'][string];

const POLL_MS = 2000;

const describe = (entry: Entry): { label: string; tone: string } => {
  if (entry === 'Queued') {
    return { label: 'na fila', tone: 'warn' };
  }
  if ('Analyzing' in entry) {
    return { label: `processando ${Math.round(entry.Analyzing)}%`, tone: 'ok' };
  }
  return { label: 'falhou', tone: 'warn' };
};

const failure = (entry: Entry): string =>
  typeof entry === 'object' && 'Failed' in entry ? entry.Failed : '';

/** The songs the engine is processing or waiting to process, refreshed while the tab is open. */
export function QueueList() {
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    const poll = async () => {
      try {
        const queue = await call('load_analysis_queue', queueSchema);
        if (live) {
          setEntries(queue.entries);
          setError('');
        }
      } catch (problem) {
        if (live) {
          setError(String(problem));
        }
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);

  const hashes = Object.keys(entries);
  const missing = hashes.filter((hash) => titles[hash] === undefined).join(',');

  useEffect(() => {
    let live = true;
    const load = async (hash: string) => {
      const song = await loadSong(hash);
      if (live && song !== undefined) {
        setTitles((known) => ({ ...known, [hash]: `${song.title} — ${song.artist}` }));
      }
    };
    if (missing !== '') {
      void Promise.all(missing.split(',').map(load));
    }
    return () => {
      live = false;
    };
  }, [missing]);

  if (error !== '') {
    return <p className="error">{error}</p>;
  }
  if (hashes.length === 0) {
    return <p className="muted">Nada sendo processado.</p>;
  }
  return (
    <ul className="queue">
      {hashes.map((hash) => {
        const entry = entries[hash];
        const state = entry === undefined ? null : describe(entry);
        const reason = entry === undefined ? '' : failure(entry);
        return (
          <li key={hash}>
            <span className="title">{titles[hash] ?? 'Música'}</span>
            {state === null ? null : <span className={`badge ${state.tone}`}>{state.label}</span>}
            {reason === '' ? null : <span className="muted hint">{reason}</span>}
          </li>
        );
      })}
    </ul>
  );
}
