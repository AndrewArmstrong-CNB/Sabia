import { useEffect, useState } from 'react';
import { z } from 'zod';

import { call, loadSongs, pickFolder } from './api';
import type { Song } from './types';

const PAGE = 100;

const statusOf = (song: Song): { label: string; tone: string } => {
  if (!song.is_analyzed) {
    return { label: 'sem processar', tone: 'warn' };
  }
  return { label: 'pronta', tone: 'ok' };
};

const chooseFolder = async (onRefresh: () => void) => {
  const path = await pickFolder('Pasta com as suas músicas');
  if (path === null || path === '') {
    return;
  }
  await call('set_library_source', z.unknown(), { source: { kind: 'folder', path } });
  // The scan runs in the background, so look again shortly.
  setTimeout(onRefresh, 2500);
};

export function SongList({
  selected,
  onSelect,
  onRefresh,
}: {
  selected: string | null;
  onSelect: (song: Song) => void;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    const run = async () => {
      try {
        const page = await loadSongs(search.trim(), 0, PAGE);
        if (current) {
          setSongs(page.processed);
          setMore(page.processed.length >= PAGE);
          setError('');
        }
      } catch (failure) {
        setError(String(failure));
      }
    };
    const timer = setTimeout(() => void run(), 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search]);

  const loadMore = async () => {
    const page = await loadSongs(search.trim(), songs.length, PAGE);
    setSongs((existing) => [...existing, ...page.processed]);
    setMore(page.processed.length >= PAGE);
  };

  return (
    <aside className="songs">
      <div className="folder">
        <button type="button" onClick={() => void chooseFolder(onRefresh)}>
          Pasta de músicas…
        </button>
        <button type="button" className="ghost" onClick={onRefresh}>
          Atualizar
        </button>
      </div>
      <input
        type="search"
        placeholder="Buscar músicas"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {error === '' ? null : <p className="error">{error}</p>}
      <ul>
        {songs.map((song) => {
          const status = statusOf(song);
          return (
            <li key={song.file_hash}>
              <button
                type="button"
                className={song.file_hash === selected ? 'song active' : 'song'}
                onClick={() => onSelect(song)}
              >
                <span className="title">{song.title}</span>
                <span className="artist">{song.artist}</span>
                <span className={`badge ${status.tone}`}>{status.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {more ? (
        <button type="button" className="ghost" onClick={() => void loadMore()}>
          Carregar mais
        </button>
      ) : null}
    </aside>
  );
}
