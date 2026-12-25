import { z } from 'zod';

import { invoke, listen, type UnlistenFn } from './runtime';
import { duetSingersSchema, songSchema, type DuetSingers } from './schemas';

const playbackQueueEntrySchema = z.object({
  id: z.string(),
  song: songSchema,
  tempo: z.number(),
  keyOffset: z.number(),
  addedBy: z.string().optional(),
  singers: duetSingersSchema.optional(),
});
const playbackQueueSchema = z.array(playbackQueueEntrySchema);

export type PlaybackQueueEntry = z.infer<typeof playbackQueueEntrySchema>;

const parseQueue = (value: unknown): PlaybackQueueEntry[] => playbackQueueSchema.parse(value);

export const loadPlaybackQueue = async (): Promise<PlaybackQueueEntry[]> =>
  parseQueue(await invoke('load_playback_queue'));

export const addPlaybackQueueEntry = async (input: {
  fileHash: string;
  tempo: number;
  keyOffset: number;
  addToFront?: boolean;
  addedBy?: string;
  singers?: DuetSingers;
}): Promise<PlaybackQueueEntry[]> =>
  parseQueue(await invoke('add_playback_queue_entry', { addToFront: false, ...input }));

/** Queues every song of a playlist that is ready to sing, in the playlist's order. */
export const addPlaylistToQueue = async (input: {
  playlist: string;
  addToFront: boolean;
  addedBy?: string;
}): Promise<PlaybackQueueEntry[]> => parseQueue(await invoke('add_playlist_to_queue', input));

export const movePlaybackQueueEntry = async (
  id: string,
  targetIndex: number,
): Promise<PlaybackQueueEntry[]> =>
  parseQueue(await invoke('move_playback_queue_entry', { id, targetIndex }));

export const removePlaybackQueueEntry = async (id: string): Promise<PlaybackQueueEntry[]> =>
  parseQueue(await invoke('remove_playback_queue_entry', { id }));

export const clearPlaybackQueue = async (): Promise<PlaybackQueueEntry[]> =>
  parseQueue(await invoke('clear_playback_queue'));

export const onPlaybackQueueChanged = async (
  callback: (entries: PlaybackQueueEntry[]) => void,
): Promise<UnlistenFn> =>
  await listen<unknown>('playback-queue-changed', ({ payload }) => callback(parseQueue(payload)));
