import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { call } from './api';
import { applyDetails } from './auto-lookup';
import {
  downloadWithSpotdl,
  loadPlaylist,
  spotdlInstalled,
  waitForFile,
  type PlaylistTrack,
} from './spotdl';
import type { Node } from './use-node';

/** What happened to a song of the list while it is being downloaded. */
type Step =
  | { kind: 'waiting' }
  | { kind: 'busy' }
  | { kind: 'done' }
  | { kind: 'failed'; why: string };

const keyOf = (track: PlaylistTrack): string =>
  track.url ?? `${track.artist}|${track.title}|${track.album}`;

const minutes = (seconds: number | null): string =>
  seconds === null
    ? ''
    : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

const describe = (track: PlaylistTrack): string =>
  [track.artist, track.album, track.year?.toString(), minutes(track.durationSecs)]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ');

/** Downloads one song, writes its details onto it and, when asked, queues it for processing. */
async function fetchOne(track: PlaylistTrack, process: boolean): Promise<void> {
  const path = await downloadWithSpotdl(track.url ?? `${track.artist} - ${track.title}`);
  const song = await waitForFile(path);
  // Only the catalogue's cover host is fetched by the Studio, so the file keeps SpotDL's own cover.
  const saved = await applyDetails(song, {
    title: track.title,
    artist: track.artist,
    album: track.album,
    genre: track.genre,
    coverUrl: null,
  });
  if (process) {
    await call('enqueue', z.unknown(), { target: { kind: 'hashes', hashes: [saved.file_hash] } });
  }
}

/** The list read from Spotify and which songs of it are picked; what the server has stays unpicked. */
function usePlaylist(node: Node) {
  const [tracks, setTracks] = useState<PlaylistTrack[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const missing = (list: PlaylistTrack[]): Set<string> =>
    new Set(list.filter((track) => !node.onServer(track)).map(keyOf));

  const load = async (link: string) => {
    setLoading(true);
    setError('');
    try {
      const found = await loadPlaylist(link);
      setTracks(found);
      setPicked(missing(found));
    } catch (failure) {
      setTracks(null);
      setError(String(failure));
    } finally {
      setLoading(false);
    }
  };

  const toggle = (key: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });

  return {
    tracks,
    picked,
    loading,
    error,
    load,
    toggle,
    pickMissing: () => setPicked(missing(tracks ?? [])),
    pickAll: () => setPicked(new Set((tracks ?? []).map(keyOf))),
  };
}

/** Downloads the songs one after the other, so SpotDL and the catalogue are not flooded. */
function useDownloads(onDownloaded: () => void) {
  const [steps, setSteps] = useState<Readonly<Record<string, Step>>>({});
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState('');
  const stopped = useRef(false);

  const setStep = (track: PlaylistTrack, step: Step) =>
    setSteps((current) => ({ ...current, [keyOf(track)]: step }));

  const next = async (queue: PlaylistTrack[], process: boolean, position = 0): Promise<number> => {
    const track = queue[position];
    if (track === undefined || stopped.current) {
      return 0;
    }
    setStep(track, { kind: 'busy' });
    setNote(`Baixando ${position + 1} de ${queue.length}: ${track.title}`);
    const worked = await fetchOne(track, process).then(
      () => true,
      (failure: unknown) => {
        setStep(track, { kind: 'failed', why: String(failure) });
        return false;
      },
    );
    if (worked) {
      setStep(track, { kind: 'done' });
      onDownloaded();
    }
    return (worked ? 1 : 0) + (await next(queue, process, position + 1));
  };

  const start = async (queue: PlaylistTrack[], process: boolean) => {
    stopped.current = false;
    setRunning(true);
    setSteps(Object.fromEntries(queue.map((track) => [keyOf(track), { kind: 'waiting' }])));
    const done = await next(queue, process);
    setRunning(false);
    setNote(
      `${done} de ${queue.length} música(s) baixada(s)${process ? ' e na fila de processamento' : ''}.`,
    );
  };

  return {
    steps,
    running,
    note,
    start,
    stop: () => {
      stopped.current = true;
    },
  };
}

function StatusOf({ step, onServer }: { step: Step | undefined; onServer: boolean }) {
  if (step?.kind === 'busy') {
    return <span className="status">Baixando…</span>;
  }
  if (step?.kind === 'done') {
    return <span className="status ok">Baixada</span>;
  }
  if (step?.kind === 'failed') {
    return (
      <span className="status bad" title={step.why}>
        Falhou
      </span>
    );
  }
  return onServer ? <span className="status ok">Já no servidor</span> : null;
}

function TrackRow({
  track,
  picked,
  step,
  onServer,
  locked,
  onToggle,
}: {
  track: PlaylistTrack;
  picked: boolean;
  step: Step | undefined;
  onServer: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  return (
    <li className={picked ? 'picked' : ''}>
      {track.coverUrl === null ? (
        <span className="art" />
      ) : (
        <img className="art" src={track.coverUrl} alt="" loading="lazy" />
      )}
      <span className="text">
        <span className="title">{track.title}</span>
        <span className="artist">{describe(track)}</span>
      </span>
      <span>
        <StatusOf step={step} onServer={onServer} />{' '}
        {locked ? null : (
          <input
            type="checkbox"
            aria-label={`Selecionar ${track.title}`}
            checked={picked}
            onChange={onToggle}
          />
        )}
      </span>
    </li>
  );
}

function Results({
  node,
  list,
  downloads,
  installed,
}: {
  node: Node;
  list: ReturnType<typeof usePlaylist>;
  downloads: ReturnType<typeof useDownloads>;
  installed: boolean;
}) {
  const [process, setProcess] = useState(true);
  const { tracks, picked } = list;
  const { running } = downloads;
  const queue = (tracks ?? []).filter((track) => picked.has(keyOf(track)));

  return (
    <>
      <div className="playlist-actions">
        <button
          type="button"
          className="primary"
          disabled={running || !installed || queue.length === 0}
          onClick={() => void downloads.start(queue, process)}
        >
          {running ? 'Baixando…' : `Baixar ${queue.length} selecionada(s)`}
        </button>
        {running ? (
          <button type="button" onClick={downloads.stop}>
            Parar depois desta
          </button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={list.pickMissing}>
              Só as que faltam
            </button>
            <button type="button" className="ghost" onClick={list.pickAll}>
              Todas
            </button>
          </>
        )}
      </div>
      <label className="muted">
        <input
          type="checkbox"
          checked={process}
          disabled={running}
          onChange={(event) => setProcess(event.target.checked)}
        />{' '}
        Colocar na fila de processamento depois de baixar
      </label>
      {downloads.note === '' ? null : <p className="muted">{downloads.note}</p>}
      <ul className="found">
        {(tracks ?? []).map((track) => (
          <TrackRow
            key={keyOf(track)}
            track={track}
            picked={picked.has(keyOf(track))}
            step={downloads.steps[keyOf(track)]}
            onServer={node.onServer(track)}
            locked={running}
            onToggle={() => list.toggle(keyOf(track))}
          />
        ))}
      </ul>
    </>
  );
}

/** Lists a Spotify playlist or album, flags what the server already has, and downloads the songs picked. */
export function PlaylistPanel({ node, onDownloaded }: { node: Node; onDownloaded: () => void }) {
  const [link, setLink] = useState('');
  const [installed, setInstalled] = useState<boolean | null>(null);
  const list = usePlaylist(node);
  const downloads = useDownloads(onDownloaded);

  useEffect(() => {
    let live = true;
    void spotdlInstalled().then((value) => {
      if (live) {
        setInstalled(value);
      }
      return value;
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="find">
      {installed === false ? (
        <div className="notice">
          <p className="muted">
            O SpotDL não está instalado. Instale-o na aba Buscar antes de baixar uma playlist.
          </p>
        </div>
      ) : null}
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void list.load(link.trim());
        }}
      >
        <input
          type="url"
          placeholder="Link da playlist ou do álbum no Spotify"
          value={link}
          disabled={downloads.running}
          onChange={(event) => setLink(event.target.value)}
        />
        <button type="submit" disabled={list.loading || downloads.running || link.trim() === ''}>
          {list.loading ? 'Lendo…' : 'Carregar'}
        </button>
      </form>
      {list.error === '' ? null : <p className="error">{list.error}</p>}
      {node.link === null && list.tracks !== null ? (
        <p className="muted">Sem servidor conectado, não dá para saber quais músicas ele já tem.</p>
      ) : null}
      {list.tracks === null ? null : (
        <Results node={node} list={list} downloads={downloads} installed={installed === true} />
      )}
    </div>
  );
}
