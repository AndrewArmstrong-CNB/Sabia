import { invoke } from '@tauri-apps/api/core';
import { message as showMessage } from '@tauri-apps/plugin-dialog';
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
  /** The hash of the audio the song was made from; it survives an update. Missing on older servers. */
  source: z.string().nullish(),
  /** When the song was last exported from Studio, in Unix seconds; 0 or missing for older bundles. */
  revision: z.number().nullish(),
});

export type ServerSong = z.infer<typeof serverSongSchema>;

/** The songs the server can already play. */
export async function loadServerSongs(): Promise<ServerSong[]> {
  return z.array(serverSongSchema).parse(await nodeCall('GET', '/api/node/songs'));
}

const plain = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '');

/** Whether two songs are the same one: the same title, and one artist name holding the other ("feat." credits). */
export function sameSong(
  left: { title: string; artist: string },
  right: { title: string; artist: string },
): boolean {
  const [title, artist, otherArtist] = [plain(left.title), plain(left.artist), plain(right.artist)];
  return (
    title !== '' &&
    title === plain(right.title) &&
    artist !== '' &&
    otherArtist !== '' &&
    (artist.includes(otherArtist) || otherArtist.includes(artist))
  );
}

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

/** The user chose not to send the song; a request it was for goes back to the queue. */
export class SendCancelled extends Error {}

const UPDATE = 'Atualizar';
const KEEP_BOTH = 'Manter as duas';

/** What to do with a song the server already has: the hash of the one to replace, or null to keep both. */
async function askToUpdate(existing: ServerSong): Promise<string | null> {
  const revision = existing.revision ?? 0;
  const when =
    revision > 0 ? `, enviada em ${new Date(revision * 1000).toLocaleDateString('pt-BR')}` : '';
  const answer = await showMessage(
    `O servidor já tem "${existing.title}" de ${existing.artist}${when}. Atualizar a música que está lá ou manter as duas?`,
    {
      title: 'Música já está no servidor',
      kind: 'info',
      buttons: { yes: UPDATE, no: KEEP_BOTH, cancel: 'Cancelar' },
    },
  );
  if (answer === UPDATE || answer === 'Yes') {
    return existing.fileHash;
  }
  if (answer === KEEP_BOTH || answer === 'No') {
    return null;
  }
  throw new SendCancelled('Envio cancelado.');
}

/**
 * Sends a finished song: the answer to a request, or a new song when there is none. When the server
 * already has the song (the same audio, else the same title and artist) the user chooses to update it.
 */
export async function sendSong(
  song: { file_hash: string; title: string; artist: string },
  requestId: string | null,
  name: string,
): Promise<void> {
  requireApp();
  const [source, known] = await Promise.all([
    invoke<string>('song_source', { fileHash: song.file_hash }),
    loadServerSongs().catch(() => []),
  ]);
  const existing =
    known.find((candidate) => candidate.source === source) ??
    known.find((candidate) => sameSong(candidate, song));
  const replace = existing === undefined ? null : await askToUpdate(existing);
  await invoke('send_song', { fileHash: song.file_hash, requestId, name, replace });
}
