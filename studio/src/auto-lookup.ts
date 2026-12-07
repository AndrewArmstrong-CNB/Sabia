import { useEffect, useRef } from 'react';
import { z } from 'zod';

import { call } from './api';
import { songSchema, type Song } from './types';

const STORAGE_KEY = 'sabia.studio.looked-up';
const PAUSE_MS = 1500;

const candidateSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  genre: z.string().nullable(),
  coverUrl: z.string().nullable(),
  confident: z.boolean(),
});

const readDone = (): Set<string> => {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return new Set(
      Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : [],
    );
  } catch {
    return new Set();
  }
};

const writeDone = (done: Set<string>): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...done]));
  } catch {
    // Without storage the songs are simply looked up again next time.
  }
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type Details = {
  title: string;
  artist: string;
  album: string;
  genre: string | null;
  coverUrl: string | null;
};

/** Writes the names, album, genre and cover onto the song. */
export async function applyDetails(song: Song, details: Details): Promise<Song> {
  let cover: { kind: 'keep' } | { kind: 'set'; jpeg_base64: string } = { kind: 'keep' };
  if (details.coverUrl !== null) {
    try {
      cover = {
        kind: 'set',
        jpeg_base64: await call('fetch_cover', z.string(), { url: details.coverUrl }),
      };
    } catch {
      // A cover that cannot be fetched should not stop the rest.
    }
  }
  return await call('update_song_metadata', songSchema, {
    fileHash: song.file_hash,
    edit: {
      title: details.title,
      artist: details.artist,
      album: details.album,
      genre: details.genre,
      cover,
    },
  });
}

/** Asks the catalogue about one song and, when it is sure, fills it in. */
export async function lookUpSong(song: Song): Promise<boolean> {
  const found = await call('lookup_metadata', z.array(candidateSchema), {
    fileHash: song.file_hash,
  });
  const best = found[0];
  if (best?.confident !== true) {
    return false;
  }
  await applyDetails(song, best);
  return true;
}

/**
 * Looks every song of the list up in the catalogue once, one at a time so the catalogue is not
 * flooded, and calls `onChanged` after a batch in which something was filled in.
 */
export function useAutoLookup(songs: Song[], onChanged: () => void): void {
  const running = useRef(false);
  const stopped = useRef(false);
  const latest = useRef(songs);
  const notify = useRef(onChanged);

  useEffect(() => {
    latest.current = songs;
    notify.current = onChanged;
  });

  useEffect(() => {
    stopped.current = false;

    return () => {
      stopped.current = true;
    };
  }, []);

  useEffect(() => {
    const done = readDone();
    if (running.current || !songs.some((song) => !done.has(song.file_hash))) {
      return;
    }
    running.current = true;
    const nextSong = () => latest.current.find((song) => !done.has(song.file_hash));
    const step = async (changed: boolean): Promise<boolean> => {
      const song = nextSong();
      if (song === undefined || stopped.current) {
        return changed;
      }
      let updated = false;
      try {
        updated = await lookUpSong(song);
      } catch {
        // Offline or rate limited: leave this song for the next time.
        return changed;
      }
      done.add(song.file_hash);
      writeDone(done);
      await sleep(PAUSE_MS);
      return await step(changed || updated);
    };
    void step(false).then((changed) => {
      running.current = false;
      if (changed && !stopped.current) {
        notify.current();
      }
      return changed;
    });
  }, [songs]);
}
