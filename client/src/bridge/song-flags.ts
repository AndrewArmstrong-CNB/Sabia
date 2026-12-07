import { z } from 'zod';

const reasonSchema = z.enum(['wrong_lyrics', 'bad_timing', 'bad_audio', 'wrong_info', 'other']);

const songFlagSchema = z.object({
  id: z.string(),
  created: z.number(),
  fileHash: z.string(),
  title: z.string(),
  artist: z.string(),
  reason: reasonSchema,
  note: z.string(),
  flaggedBy: z.string(),
  status: z.enum(['open', 'resolved', 'dismissed']),
  closedBy: z.string().nullable(),
});

const flagListSchema = z.object({
  admin: z.boolean(),
  flags: z.array(songFlagSchema),
});

export type FlagReason = z.infer<typeof reasonSchema>;
export type SongFlag = z.infer<typeof songFlagSchema>;
export type FlagList = z.infer<typeof flagListSchema>;

export const FLAG_REASONS: FlagReason[] = [
  'wrong_lyrics',
  'bad_timing',
  'bad_audio',
  'wrong_info',
  'other',
];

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

/** Administrators get every flag; everyone else only their own. */
export const loadSongFlags = async (): Promise<FlagList> =>
  flagListSchema.parse(await (await send('/api/song-flags', 'GET')).json());

export const flagSong = async (
  fileHash: string,
  reason: FlagReason,
  note: string,
): Promise<void> => {
  await send('/api/song-flags', 'POST', { fileHash, reason, note });
};

export const closeSongFlag = async (id: string, action: 'resolve' | 'dismiss'): Promise<void> => {
  await send(`/api/song-flags/${encodeURIComponent(id)}/${action}`, 'POST');
};

/** Administrators only: removes the song's file and everything made from it. */
export const deleteSong = async (fileHash: string): Promise<void> => {
  await send(`/api/songs/${encodeURIComponent(fileHash)}`, 'DELETE');
};
