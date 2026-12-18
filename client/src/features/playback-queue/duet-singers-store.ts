import { loadTranscript } from '@/bridge/playback-commands';
import type { DuetSingers } from '@/bridge/schemas';
import type { Song } from '@/types/Song';

/** The person closed the question, so the song is not queued. */
export class DuetCancelled extends Error {}

export type Pending = { song: Song; resolve: (singers: DuetSingers) => void; reject: () => void };

let pending: Pending | null = null;

export const currentQuestion = (): Pending | null => pending;

export const subscribeQuestion = (listener: () => void): (() => void) => {
  listeners.add(listener);

  return () => listeners.delete(listener);
};
const listeners = new Set<() => void>();
export const publish = (next: Pending | null) => {
  pending = next;
  for (const listener of listeners) {
    listener();
  }
};

/** Whether anyone sings a second part: lines of the second singer, or sung together. */
const isDuet = async (song: Song): Promise<boolean> => {
  try {
    const { segments } = await loadTranscript(song.file_hash);
    return segments.some((segment) => segment.voice === 'duet' || segment.voice === 'both');
  } catch {
    return false;
  }
};

/**
 * For a duet, asks who sings each part and resolves with the answer; for any other song resolves
 * at once with nothing. Rejects with `DuetCancelled` when the question is closed.
 */
export const askSingers = async (song: Song): Promise<DuetSingers | undefined> => {
  if (!(await isDuet(song))) {
    return undefined;
  }

  return await new Promise<DuetSingers>((resolve, reject) => {
    pending?.reject();
    publish({ song, resolve, reject: () => reject(new DuetCancelled()) });
  });
};
