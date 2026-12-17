import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import {
  ALACARTE_MISSING,
  alacarteConfigured,
  findInLibrary,
  requestFromAlacarte,
  waitForInLibrary,
} from './alacarte';
import { appVersion, call, exportSong, loadConfig, loadSong } from './api';
import {
  heartbeat,
  isOnServer,
  loadRequests,
  loadServerSongs,
  requestSchema,
  type ServerSong,
  SendCancelled,
  sendSong,
  serverLink,
  stepRequest,
  type SongRequest,
} from './server';
import { songSchema, type Song } from './types';
import { queueSchema } from './use-song-list';

const POLL_MS = 15_000;
const ANALYSIS_POLL_MS = 2000;
const ANALYSIS_MISSING_TRIES = 5;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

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

/** Makes the song of a request: details, voice and lyrics, the project saved in the export folder, then sent to the server. */
async function produce(
  request: SongRequest,
  song: Song,
  exportDir: string,
  say: (message: string) => void,
): Promise<void> {
  // A song that is already processed is only exported and sent: its details and lyrics are the user's own.
  if (song.is_analyzed) {
    say('A música já está processada');
  } else {
    await describe(song, request);
    say('Separando a voz, buscando e alinhando a letra');
    await call('enqueue', z.unknown(), { target: { kind: 'hashes', hashes: [song.file_hash] } });
    await waitForAnalysis(song.file_hash);
  }
  say('Salvando o projeto na pasta de saída');
  await exportSong(song.file_hash, exportDir);
  say('Enviando ao servidor');
  await sendSong(song, request.id, `${request.artist} ${request.title}`);
}

/** What a request needs before it is taken: the export folder, and the song or a way to ask for it. */
async function checkReady(
  request: SongRequest,
): Promise<{ problem: string } | { exportDir: string; song: Song | undefined }> {
  const exportDir = (await loadConfig()).export_dir;
  if (typeof exportDir !== 'string' || exportDir === '') {
    return { problem: 'Defina a pasta de saída em Configurações antes de processar pedidos.' };
  }
  const song = await findInLibrary(request);
  if (song === undefined && !(await alacarteConfigured())) {
    return { problem: ALACARTE_MISSING };
  }
  return { exportDir, song };
}

/** The song of the request: the one in the music folder, or the one Alacarte puts there when asked. */
async function getSong(
  request: SongRequest,
  found: Song | undefined,
  say: (message: string) => void,
): Promise<Song> {
  if (found !== undefined) {
    say('A música já está na pasta de músicas');
    return found;
  }
  say('Pedindo ao Alacarte');
  await requestFromAlacarte(request);
  say('Esperando a música chegar na pasta de músicas');
  return await waitForInLibrary(request);
}

const SENT_KEY = 'sabia.sent-requests';
const SENT_KEPT = 50;

/** The requests this Studio sent to the server; the server stops listing a request once it is done. */
function loadSent(): SongRequest[] {
  try {
    return z.array(requestSchema).parse(JSON.parse(localStorage.getItem(SENT_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

function saveSent(sent: SongRequest[]): void {
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify(sent));
  } catch {
    // Without storage the list lasts until the Studio closes.
  }
}

export type Node = {
  /** The connected server, or null. */
  link: string | null;
  requests: SongRequest[];
  /** The requests this Studio sent, which the server now has. */
  sent: SongRequest[];
  /** Whether the server already has a song with this title and artist (or this audio). */
  onServer: (song: { title: string; artist: string; fileHash?: string }) => boolean;
  /** The requests being made right now, each with what it is doing. */
  working: Readonly<Record<string, string>>;
  error: string;
  refresh: () => Promise<void>;
  /** Whether the music folder already has the song of this request. */
  libraryOf: (request: SongRequest) => Song | undefined;
  /** Without the song in the music folder, only downloads it via Alacarte; with it there, processes and sends. */
  fulfil: (request: SongRequest) => Promise<void>;
};

/** This Studio as a node: while it is open it tells the server so, lists the requests and makes the ones the operator takes. */
export function useNode(): Node {
  const [link, setLink] = useState<string | null>(null);
  const [requests, setRequests] = useState<SongRequest[]>([]);
  const [serverSongs, setServerSongs] = useState<ServerSong[]>([]);
  const [sent, setSent] = useState<SongRequest[]>(loadSent);
  const [have, setHave] = useState<Record<string, Song>>({});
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
        setHave({});
        setServerSongs([]);
        return;
      }
      const ready = await call('is_ready', z.boolean()).catch(() => false);
      await heartbeat(await appVersion(), ready, busyRef.current.values().next().value ?? null);
      const list = await loadRequests();
      setRequests(list);
      const found = await Promise.all(
        list.map(
          async (request) =>
            [request.id, await findInLibrary(request).catch(() => undefined)] as const,
        ),
      );
      setHave(
        Object.fromEntries(
          found.flatMap(([id, song]) => (song === undefined ? [] : [[id, song] as const])),
        ),
      );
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

  const fulfil = useCallback(
    async (request: SongRequest) => {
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
        const ready = await checkReady(request);
        if ('problem' in ready) {
          setFailure(ready.problem);
          return;
        }
        if (request.status === 'approved') {
          await stepRequest(request.id, 'claim');
        }
        const song = await getSong(request, ready.song, say).catch(async (problem: unknown) => {
          // A song that could not be had is not the request's fault: it goes back to the queue.
          await stepRequest(request.id, 'release').catch(() => undefined);
          setFailure(`Não foi possível baixar: ${String(problem)}`);
          return null;
        });
        // A song just downloaded is only checked in the folder: the operator looks, then asks to process.
        if (song !== null && ready.song === undefined) {
          say('Baixada. Confira e processe');
        } else if (song !== null) {
          await produce(request, song, ready.exportDir, say);
          setSent((before) => {
            const after = [
              { ...request, status: 'done' as const, message: null },
              ...before.filter((item) => item.id !== request.id),
            ].slice(0, SENT_KEPT);
            saveSent(after);
            return after;
          });
        }
      } catch (problem) {
        setFailure(String(problem));
        // Giving up on sending is not the request's fault: it goes back to the queue.
        const step = problem instanceof SendCancelled ? 'release' : 'fail';
        await stepRequest(request.id, step, String(problem)).catch(() => undefined);
      } finally {
        busyRef.current.delete(request.id);
        setWorking(({ [request.id]: _done, ...rest }) => rest);
        await refresh();
      }
    },
    [refresh],
  );

  const libraryOf = useCallback((request: SongRequest) => have[request.id], [have]);

  const onServer = useCallback(
    (song: { title: string; artist: string; fileHash?: string }) => isOnServer(serverSongs, song),
    [serverSongs],
  );

  return {
    link,
    requests,
    sent: sent.filter((item) => !requests.some((open) => open.id === item.id)),
    onServer,
    working,
    error: failure === '' ? error : failure,
    libraryOf,
    refresh,
    fulfil,
  };
}
