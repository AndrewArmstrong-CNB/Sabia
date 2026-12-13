import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { appVersion, call, loadSong, loadSongs } from './api';
import {
  heartbeat,
  importRequestAudio,
  isOnServer,
  loadRequests,
  loadServerSongs,
  type ServerSong,
  pickAudio,
  sendSong,
  serverLink,
  stepRequest,
  type SongRequest,
} from './server';
import { downloadWithSpotdl, spotdlInstalled } from './spotdl';
import { songSchema, type Song } from './types';
import { queueSchema } from './use-song-list';

const POLL_MS = 15_000;
const SCAN_WAIT_TRIES = 90;
const SCAN_WAIT_MS = 1000;
const ANALYSIS_POLL_MS = 2000;
const ANALYSIS_MISSING_TRIES = 5;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The scanner adds the copied audio to the library on its own; wait until it shows up. */
async function waitForSong(
  path: string,
  requestId: string,
  tries = SCAN_WAIT_TRIES,
): Promise<Song> {
  const stem =
    path
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.[^.]+$/, '') ?? '';
  const page = await loadSongs(stem, 0, 50);
  const found = page.processed.find((song) => song.path.includes(requestId));
  if (found !== undefined) {
    return found;
  }
  if (tries <= 1) {
    throw new Error('A música não apareceu na biblioteca. Confira a pasta de músicas.');
  }
  await sleep(SCAN_WAIT_MS);
  return await waitForSong(path, requestId, tries - 1);
}

/** Waits for the engine to finish the song, so its separated voice exists before it is sent. */
async function waitForAnalysis(fileHash: string, missing = 0): Promise<void> {
  const queue = await call('load_analysis_queue', queueSchema);
  const entry = queue.entries[fileHash];
  if (entry === undefined) {
    const song = await loadSong(fileHash);
    if (song?.is_analyzed === true) {
      return;
    }
    if (missing + 1 >= ANALYSIS_MISSING_TRIES) {
      throw new Error('O processamento da música foi cancelado antes de terminar.');
    }
    await sleep(ANALYSIS_POLL_MS);
    return await waitForAnalysis(fileHash, missing + 1);
  }
  if (typeof entry === 'object' && 'Failed' in entry) {
    throw new Error(`O processamento da música falhou: ${entry.Failed}`);
  }
  await sleep(ANALYSIS_POLL_MS);
  return await waitForAnalysis(fileHash);
}

/** What the request knows about the song, written onto the song so the server gets it too. */
async function describe(song: Song, request: SongRequest): Promise<void> {
  let cover: { kind: 'keep' } | { kind: 'set'; jpeg_base64: string } = { kind: 'keep' };
  if (request.coverUrl !== null) {
    try {
      cover = {
        kind: 'set',
        jpeg_base64: await call('fetch_cover', z.string(), { url: request.coverUrl }),
      };
    } catch {
      // A cover that cannot be fetched should not stop the song.
    }
  }
  await call('update_song_metadata', songSchema, {
    fileHash: song.file_hash,
    edit: {
      title: request.title,
      artist: request.artist,
      album: request.album,
      genre: request.genre,
      cover,
    },
  });
}

async function produce(
  request: SongRequest,
  source: string,
  say: (message: string) => void,
  /** The audio is already in the request's folder (it was downloaded there). */
  placed = false,
): Promise<void> {
  let copied = source;
  if (!placed) {
    say('Copiando o áudio');
    copied = await importRequestAudio(request.id, source);
  }
  say('Adicionando à biblioteca');
  const song = await waitForSong(copied, request.id);
  await describe(song, request);
  say('Separando a voz, buscando e alinhando a letra');
  await call(song.is_analyzed ? 'reanalyze_full' : 'enqueue', z.unknown(), {
    target: { kind: 'hashes', hashes: [song.file_hash] },
  });
  await waitForAnalysis(song.file_hash);
  say('Enviando ao servidor');
  await sendSong(song.file_hash, request.id, `${request.artist} ${request.title}`);
}

export type Node = {
  /** The connected server, or null. */
  link: string | null;
  requests: SongRequest[];
  /** Whether the server already has a song with this title and artist (or this audio). */
  onServer: (song: { title: string; artist: string; fileHash?: string }) => boolean;
  /** The requests being made right now, each with what it is doing. */
  working: Readonly<Record<string, string>>;
  error: string;
  refresh: () => Promise<void>;
  fulfil: (request: SongRequest) => Promise<void>;
  /** Downloads the audio with SpotDL instead of asking for a file, then makes the song. */
  fulfilDownloading: (request: SongRequest) => Promise<void>;
};

/** This Studio as a node: while it is open it tells the server so, lists the requests and makes the ones the operator takes. */
export function useNode(): Node {
  const [link, setLink] = useState<string | null>(null);
  const [requests, setRequests] = useState<SongRequest[]>([]);
  const [serverSongs, setServerSongs] = useState<ServerSong[]>([]);
  const [working, setWorking] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  /** What went wrong making a request; kept apart so the next refresh does not wipe it. */
  const [failure, setFailure] = useState('');
  const busyRef = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    try {
      const current = await serverLink();
      setLink(current);
      if (current === null) {
        setRequests([]);
        setServerSongs([]);
        return;
      }
      const ready = await call('is_ready', z.boolean()).catch(() => false);
      await heartbeat(await appVersion(), ready, busyRef.current.values().next().value ?? null);
      setRequests(await loadRequests());
      // A server too old to list its songs just means nothing is flagged as already there.
      setServerSongs(await loadServerSongs().catch(() => []));
      setError('');
    } catch (cause) {
      setError(String(cause));
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const make = useCallback(
    async (request: SongRequest, download: boolean) => {
      if (busyRef.current.has(request.id)) {
        return;
      }
      busyRef.current.add(request.id);
      setWorking((current) => ({ ...current, [request.id]: '' }));
      const say = (message: string) => {
        setWorking((current) => ({ ...current, [request.id]: message }));
        void stepRequest(request.id, 'progress', message).catch(() => undefined);
      };
      setFailure('');
      try {
        if (download && !(await spotdlInstalled())) {
          setFailure('Instale o SpotDL na aba Buscar antes de baixar um pedido.');
          return;
        }
        if (request.status === 'approved') {
          await stepRequest(request.id, 'claim');
        }
        if (download) {
          say('Baixando com o SpotDL');
          let file: string;
          try {
            file = await downloadWithSpotdl(`${request.artist} - ${request.title}`, request.id);
          } catch (problem) {
            // A download that did not work is not the request's fault: it goes back to the queue.
            await stepRequest(request.id, 'release').catch(() => undefined);
            setFailure(`Não foi possível baixar: ${String(problem)}`);
            return;
          }
          await produce(request, file, say, true);
          return;
        }
        const source = await pickAudio(`Áudio de ${request.artist} — ${request.title}`);
        if (source === null) {
          await stepRequest(request.id, 'release');
          return;
        }
        await produce(request, source, say);
      } catch (problem) {
        setFailure(String(problem));
        await stepRequest(request.id, 'fail', String(problem)).catch(() => undefined);
      } finally {
        busyRef.current.delete(request.id);
        setWorking(({ [request.id]: _done, ...rest }) => rest);
        await refresh();
      }
    },
    [refresh],
  );

  const fulfil = useCallback((request: SongRequest) => make(request, false), [make]);
  const fulfilDownloading = useCallback((request: SongRequest) => make(request, true), [make]);

  const onServer = useCallback(
    (song: { title: string; artist: string; fileHash?: string }) => isOnServer(serverSongs, song),
    [serverSongs],
  );

  return {
    link,
    requests,
    onServer,
    working,
    error: failure === '' ? error : failure,
    refresh,
    fulfil,
    fulfilDownloading,
  };
}
