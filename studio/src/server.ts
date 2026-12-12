import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { z } from 'zod';

const inTauri = '__TAURI_INTERNALS__' in window;

export const requestSchema = z.object({
  id: z.string(),
  requestedBy: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  year: z.number().nullable(),
  coverUrl: z.string().nullable(),
  referenceUrl: z.string().nullable(),
  status: z.enum(['pending', 'approved', 'claimed', 'processing', 'done', 'failed', 'rejected']),
  message: z.string().nullable(),
});

export type SongRequest = z.infer<typeof requestSchema>;

const requireApp = (): void => {
  if (!inTauri) {
    throw new Error('A conexão com o servidor só está disponível no aplicativo.');
  }
};

/** The server this Studio is connected to, or null. */
export async function serverLink(): Promise<string | null> {
  return inTauri ? await invoke<string | null>('server_link') : null;
}

export async function connectWithToken(server: string, token: string): Promise<void> {
  requireApp();
  await invoke('server_connect', { server, token });
}

export async function loginToServer(
  server: string,
  username: string,
  password: string,
): Promise<void> {
  requireApp();
  await invoke('server_login', { server, username, password });
}

export async function disconnectServer(): Promise<void> {
  requireApp();
  await invoke('server_disconnect');
}

async function nodeCall(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  requireApp();
  return await invoke('node_call', { method, path, body: body ?? null });
}

/** Tells the server this Studio is open, which version it is and what it is doing. */
export async function heartbeat(
  version: string,
  aiReady: boolean,
  busy: string | null,
): Promise<void> {
  await nodeCall('POST', '/api/node/heartbeat', { version, aiReady, busy });
}

/** Approved requests waiting for a Studio, and the ones this one already holds. */
export async function loadRequests(): Promise<SongRequest[]> {
  return z.array(requestSchema).parse(await nodeCall('GET', '/api/node/requests'));
}

export const serverSongSchema = z.object({
  fileHash: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
});

export type ServerSong = z.infer<typeof serverSongSchema>;

/** The songs the server can already play. */
export async function loadServerSongs(): Promise<ServerSong[]> {
  return z.array(serverSongSchema).parse(await nodeCall('GET', '/api/node/songs'));
}

const plain = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

/** Whether the server already has this song: the same audio, or the same title and artist. */
export function isOnServer(
  songs: readonly ServerSong[],
  song: { title: string; artist: string; fileHash?: string },
): boolean {
  const title = plain(song.title);
  const artist = plain(song.artist);
  return songs.some(
    (known) =>
      (song.fileHash !== undefined && known.fileHash === song.fileHash) ||
      (title !== '' && plain(known.title) === title && plain(known.artist) === artist),
  );
}

export type RequestStep = 'claim' | 'progress' | 'fail' | 'release';

export async function stepRequest(id: string, step: RequestStep, message?: string): Promise<void> {
  await nodeCall('POST', `/api/node/requests/${id}/${step}`, { message: message ?? null });
}

/** The audio the operator picks for a request: their own file, or one the operator chose to download with SpotDL. */
export async function pickAudio(title: string): Promise<string | null> {
  requireApp();
  return await open({
    title,
    filters: [{ name: 'Áudio', extensions: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus'] }],
  });
}

/** Copies the picked audio into the library and returns where it landed. */
export async function importRequestAudio(requestId: string, source: string): Promise<string> {
  return await invoke<string>('import_request_audio', { requestId, source });
}

/** Sends a finished song: the answer to a request, or a new song when there is none. */
export async function sendSong(
  fileHash: string,
  requestId: string | null,
  name: string,
): Promise<void> {
  requireApp();
  await invoke('send_song', { fileHash, requestId, name });
}
