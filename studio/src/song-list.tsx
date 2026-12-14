import { useState } from 'react';
import { z } from 'zod';

import { call, confirmAction, loadSongs, pickFolder } from './api';
import { useAutoLookup } from './auto-lookup';
import { FindPanel } from './find-panel';
import { QueueList } from './queue-list';
import { RequestItem } from './server-panel';
import type { Song } from './types';
import type { Node } from './use-node';
import { useAnalysisQueue, useSongPage, useStatusCounts, type QueueEntries } from './use-song-list';

type Tab = 'songs' | 'find' | 'queue' | 'requests';

type Filter = 'all' | 'todo' | 'queued' | 'failed' | 'ready' | 'sent' | 'unsent';

/** What each filter asks the library for; `server` narrows the ready songs to the ones the server has (or lacks). */
const FILTERS: { id: Filter; label: string; status: string | null; server?: boolean }[] = [
  { id: 'all', label: 'Todas', status: null },
  { id: 'todo', label: 'Sem processar', status: 'not_analyzed' },
  { id: 'queued', label: 'Na fila', status: 'queued' },
  { id: 'failed', label: 'Falharam', status: 'failed' },
  { id: 'ready', label: 'Prontas', status: 'analyzed' },
  { id: 'sent', label: 'No servidor', status: 'analyzed', server: true },
  { id: 'unsent', label: 'Falta enviar', status: 'analyzed', server: false },
];

/** The filters whose songs the library can count; the server ones are told apart in the list. */
const COUNTED = FILTERS.filter((candidate) => candidate.server === undefined);

const statusOf = (song: Song, queue: QueueEntries): { label: string; tone: string } => {
  const entry = queue[song.file_hash];
  if (entry === 'Queued') {
    return { label: 'na fila', tone: 'info' };
  }
  if (entry !== undefined && 'Analyzing' in entry) {
    return { label: `processando ${Math.round(entry.Analyzing)}%`, tone: 'info' };
  }
  if (entry !== undefined && 'Failed' in entry) {
    return { label: 'falhou', tone: 'bad' };
  }
  if (!song.is_analyzed) {
    return { label: 'sem processar', tone: 'warn' };
  }
  return { label: 'pronta', tone: 'ok' };
};

/** Asks first, then removes the song's file, its cache and its record for good. */
const deleteSong = async (
  song: Song,
  onDeleted: (fileHash: string) => void,
  onRefresh: () => void,
  onError: (message: string) => void,
) => {
  const sure = await confirmAction(
    `Excluir "${song.title}" para sempre? O arquivo de áudio e tudo o que foi gerado serão apagados.`,
  );
  if (!sure) {
    return;
  }
  try {
    await call('delete_song', z.unknown(), { fileHash: song.file_hash });
    onError('');
    onDeleted(song.file_hash);
    onRefresh();
  } catch (failure) {
    onError(`Não foi possível excluir: ${String(failure)}`);
  }
};

const SCAN_STEP_MS = 3000;
const SCAN_QUIET_MS = 60_000;
const SCAN_LIMIT_MS = 15 * 60_000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** A big or synced folder takes minutes to scan and its songs arrive in batches: look again until nothing new has come for a minute. */
async function followScan(onRefresh: () => void, known = -1, quiet = 0, waited = 0): Promise<void> {
  if (quiet >= SCAN_QUIET_MS || waited >= SCAN_LIMIT_MS) {
    return;
  }
  await sleep(SCAN_STEP_MS);
  let count = known;
  try {
    count = (await loadSongs('', 0, 1)).count;
  } catch {
    // A failed look counts as nothing new.
  }
  if (count !== known) {
    onRefresh();
  }
  return await followScan(
    onRefresh,
    count,
    count === known ? quiet + SCAN_STEP_MS : 0,
    waited + SCAN_STEP_MS,
  );
}

/** Reads the music folder again, so files that arrived since (by sync, by download) become songs. */
const rescan = async (onRefresh: () => void, reading: (value: boolean) => void) => {
  onRefresh();
  await call('trigger_scan', z.unknown());
  reading(true);
  await followScan(onRefresh);
  reading(false);
};

const chooseFolder = async (onRefresh: () => void, reading: (value: boolean) => void) => {
  const path = await pickFolder('Pasta com as suas músicas');
  if (path === null || path === '') {
    return;
  }
  await call('set_library_source', z.unknown(), { source: { kind: 'folder', path } });
  reading(true);
  await followScan(onRefresh);
  reading(false);
};

export function SongList({
  selected,
  onSelect,
  onDeleted,
  onRefresh,
  onSettings,
  waiting,
  node,
}: {
  selected: string | null;
  onSelect: (song: Song) => void;
  onDeleted: (fileHash: string) => void;
  onRefresh: () => void;
  onSettings: () => void;
  waiting: number;
  node: Node;
}) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<Tab>('songs');
  const [filter, setFilter] = useState<Filter>('all');
  const chosen = FILTERS.find((candidate) => candidate.id === filter);
  const status = chosen?.status ?? null;
  const page = useSongPage(search, status);
  const { counts, refresh: refreshCounts } = useStatusCounts(COUNTED);
  const refreshAll = () => {
    page.refresh();
    refreshCounts();
  };
  const queue = useAnalysisQueue(refreshAll);
  const [deleteError, setDeleteError] = useState('');
  const [reading, setReading] = useState(false);

  // Every song of the list gets its names, album, genre and cover from the music catalogue.
  useAutoLookup(page.songs, refreshAll);

  return (
    <aside className="songs">
      <div className="folder">
        <button type="button" onClick={() => void chooseFolder(onRefresh, setReading)}>
          Pasta de músicas…
        </button>
        <button
          type="button"
          className="ghost"
          title="Lê a pasta de músicas de novo, para achar arquivos novos"
          onClick={() => void rescan(onRefresh, setReading)}
        >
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
      {reading ? (
        <p className="muted hint">
          Lendo a pasta de músicas… as músicas aparecem aos poucos; uma pasta sincronizada pode
          levar alguns minutos.
        </p>
      ) : null}
      <Tabs tab={tab} onTab={setTab} requests={node.requests.length} />
      <SideTab
        tab={tab}
        node={node}
        onFound={(song) => {
          refreshAll();
          setFilter('all');
          setTab('songs');
          onSelect(song);
        }}
      />
      {tab === 'songs' ? (
        <SongsTab
          search={search}
          onSearch={setSearch}
          filter={filter}
          onFilter={setFilter}
          counts={counts}
          connected={node.link !== null}
          onServerOnly={chosen?.server}
          page={page}
          queue={queue}
          selected={selected}
          onSelect={onSelect}
          onDelete={(song) => void deleteSong(song, onDeleted, refreshAll, setDeleteError)}
          onServer={node.onServer}
        />
      ) : null}
      {deleteError === '' ? null : <p className="error">{deleteError}</p>}
    </aside>
  );
}

/** The tabs beside the song list that are panels of their own. */
function SideTab({ tab, node, onFound }: { tab: Tab; node: Node; onFound: (song: Song) => void }) {
  if (tab === 'find') {
    return <FindPanel onDownloaded={onFound} />;
  }
  if (tab === 'queue') {
    return <QueueList />;
  }
  return tab === 'requests' ? <RequestsTab node={node} /> : null;
}

type SongPage = ReturnType<typeof useSongPage>;

function FilterChips({
  filter,
  onFilter,
  counts,
  connected,
}: {
  filter: Filter;
  onFilter: (filter: Filter) => void;
  counts: Partial<Record<string, number>>;
  connected: boolean;
}) {
  return (
    <nav className="chips" aria-label="Filtrar por situação">
      {FILTERS.map(({ id, label, server }) => {
        const count = counts[id];
        // A filter with nothing in it stays out of the way, except the one in use.
        // The server ones have no count; they only make sense with a server connected.
        const hidden = server === undefined ? count === undefined || count === 0 : !connected;
        if (id !== 'all' && id !== filter && hidden) {
          return null;
        }
        return (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            className={filter === id ? 'chip active' : 'chip'}
            onClick={() => onFilter(id)}
          >
            {count === undefined ? label : `${label} ${count}`}
          </button>
        );
      })}
    </nav>
  );
}

function SongsTab({
  search,
  onSearch,
  filter,
  onFilter,
  counts,
  connected,
  onServerOnly,
  page,
  queue,
  selected,
  onSelect,
  onDelete,
  onServer,
}: {
  search: string;
  onSearch: (search: string) => void;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  counts: Partial<Record<string, number>>;
  connected: boolean;
  /** `true` lists only the songs the server has, `false` only the ones it lacks, `undefined` all. */
  onServerOnly: boolean | undefined;
  page: SongPage;
  queue: QueueEntries;
  selected: string | null;
  onSelect: (song: Song) => void;
  onDelete: (song: Song) => void;
  onServer: Node['onServer'];
}) {
  const songs =
    onServerOnly === undefined
      ? page.songs
      : page.songs.filter(
          (song) =>
            onServer({ title: song.title, artist: song.artist, fileHash: song.file_hash }) ===
            onServerOnly,
        );
  return (
    <>
      <input
        type="search"
        placeholder="Buscar músicas"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      <FilterChips filter={filter} onFilter={onFilter} counts={counts} connected={connected} />
      {page.error === '' ? null : <p className="error">{page.error}</p>}
      {songs.length === 0 && !page.more && page.error === '' ? (
        <p className="muted">Nenhuma música aqui.</p>
      ) : null}
      <SongRows
        songs={songs}
        queue={queue}
        selected={selected}
        onSelect={onSelect}
        onDelete={onDelete}
        onServer={onServer}
      />
      {page.more ? (
        <button type="button" className="ghost" onClick={page.loadMore}>
          Carregar mais
        </button>
      ) : null}
    </>
  );
}

function RequestsTab({ node }: { node: Node }) {
  if (node.link === null) {
    return <p className="muted">Conecte a um servidor em Configurações → Servidor.</p>;
  }
  return (
    <>
      {node.error === '' ? null : <p className="error">{node.error}</p>}
      {node.requests.length === 0 ? (
        <p className="muted">Nenhum pedido aguardando.</p>
      ) : (
        <ul className="requests">
          {node.requests.map((request) => (
            <RequestItem key={request.id} request={request} node={node} />
          ))}
        </ul>
      )}
    </>
  );
}

const TAB_LABELS: { id: Tab; label: string }[] = [
  { id: 'songs', label: 'Músicas' },
  { id: 'find', label: 'Buscar' },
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
  queue,
  selected,
  onSelect,
  onDelete,
  onServer,
}: {
  songs: Song[];
  queue: QueueEntries;
  selected: string | null;
  onSelect: (song: Song) => void;
  onDelete: (song: Song) => void;
  onServer: Node['onServer'];
}) {
  return (
    <ul>
      {songs.map((song) => {
        const status = statusOf(song, queue);
        return (
          <li key={song.file_hash}>
            <button
              type="button"
              className={song.file_hash === selected ? 'song active' : 'song'}
              title="Clique com o botão direito para excluir"
              onClick={() => onSelect(song)}
              onContextMenu={(event) => {
                event.preventDefault();
                onDelete(song);
              }}
            >
              <span className="title">{song.title}</span>
              <span className="artist">
                {[song.artist, song.album].filter((part) => part !== '').join(' · ')}
              </span>
              <span className="badges">
                {onServer({ title: song.title, artist: song.artist, fileHash: song.file_hash }) ? (
                  <span className="badge ok">no servidor</span>
                ) : null}
                <span className={`badge ${status.tone}`}>{status.label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
