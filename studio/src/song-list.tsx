import { useEffect, useState } from 'react';
import { z } from 'zod';

import { call, loadSongs, pickFolder } from './api';
import { QueueList } from './queue-list';
import { RequestItem } from './server-panel';
import type { Song } from './types';
import type { Node } from './use-node';

const PAGE = 100;

type Tab = 'songs' | 'queue' | 'requests';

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
  onSettings,
  waiting,
  node,
}: {
  selected: string | null;
  onSelect: (song: Song) => void;
  onRefresh: () => void;
  onSettings: () => void;
  waiting: number;
  node: Node;
}) {
  const [search, setSearch] = useState('');
  const [songs, setSongs] = useState<Song[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('songs');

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
          Recarregar
        </button>
        <button
          type="button"
          className="ghost"
          aria-label={
            waiting === 0 ? 'Configurações' : `Configurações, ${waiting} pedidos aguardando`
          }
          title={waiting === 0 ? 'Configurações' : `${waiting} pedidos aguardando`}
          onClick={onSettings}
        >
          ⚙{waiting === 0 ? '' : ` ${waiting}`}
        </button>
      </div>
      <Tabs tab={tab} onTab={setTab} requests={node.requests.length} />
      {tab === 'queue' ? <QueueList /> : null}
      {tab === 'requests' ? <RequestsTab node={node} /> : null}
      {tab === 'songs' ? (
        <>
          <input
            type="search"
            placeholder="Buscar músicas"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {error === '' ? null : <p className="error">{error}</p>}
          <SongRows songs={songs} selected={selected} onSelect={onSelect} />
          {more ? (
            <button type="button" className="ghost" onClick={() => void loadMore()}>
              Carregar mais
            </button>
          ) : null}
        </>
      ) : null}
    </aside>
  );
}

function RequestsTab({ node }: { node: Node }) {
  if (node.link === null) {
    return <p className="muted">Conecte a um servidor em Configurações → Servidor.</p>;
  }
  if (node.requests.length === 0) {
    return <p className="muted">Nenhum pedido aguardando.</p>;
  }
  return (
    <ul className="requests">
      {node.requests.map((request) => (
        <RequestItem key={request.id} request={request} node={node} />
      ))}
    </ul>
  );
}

const TAB_LABELS: { id: Tab; label: string }[] = [
  { id: 'songs', label: 'Músicas' },
  { id: 'queue', label: 'Fila' },
  { id: 'requests', label: 'Pedidos' },
];

function Tabs({ tab, onTab, requests }: { tab: Tab; onTab: (tab: Tab) => void; requests: number }) {
  return (
    <nav className="tabs">
      {TAB_LABELS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-pressed={tab === id}
          className={tab === id ? 'active' : ''}
          onClick={() => onTab(id)}
        >
          {id === 'requests' && requests > 0 ? `${label} (${requests})` : label}
        </button>
      ))}
    </nav>
  );
}

function SongRows({
  songs,
  selected,
  onSelect,
}: {
  songs: Song[];
  selected: string | null;
  onSelect: (song: Song) => void;
}) {
  return (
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
  );
}
