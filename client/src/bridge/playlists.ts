import { z } from 'zod';

const playlistSchema = z.object({
  id: z.string(),
  name: z.string(),
  fileHashes: z.array(z.string()),
});

const playlistListSchema = z.object({
  admin: z.boolean(),
  playlists: z.array(playlistSchema),
});

export type ManagedPlaylist = z.infer<typeof playlistSchema>;
export type ManagedPlaylistList = z.infer<typeof playlistListSchema>;

const send = async (path: string, method: string, body?: unknown): Promise<Response> => {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }

  return response;
};

const playlistPath = (id: string) => `/api/playlists/${encodeURIComponent(id)}`;

/** The playlists administrators made, with their songs (as file hashes) in order. */
export const loadManagedPlaylists = async (): Promise<ManagedPlaylistList> =>
  playlistListSchema.parse(await (await send('/api/playlists', 'GET')).json());

/** Administrators only. */
export const createPlaylist = async (
  name: string,
  fileHashes: readonly string[] = [],
): Promise<ManagedPlaylist> =>
  playlistSchema.parse(await (await send('/api/playlists', 'POST', { name, fileHashes })).json());

/** Administrators only: sets the name and/or the whole song list. */
export const updatePlaylist = async (
  id: string,
  change: { name?: string; fileHashes?: readonly string[] },
): Promise<ManagedPlaylist> =>
  playlistSchema.parse(await (await send(playlistPath(id), 'PUT', change)).json());

/** Administrators only: the songs stay in the library. */
export const deletePlaylist = async (id: string): Promise<void> => {
  await send(playlistPath(id), 'DELETE');
};
