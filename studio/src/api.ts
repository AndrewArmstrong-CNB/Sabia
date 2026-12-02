import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { z } from 'zod';

import { songPageSchema, songSchema, type Song } from './types';

const inTauri = '__TAURI_INTERNALS__' in window;

const fail = async (response: Response): Promise<never> => {
  const detail = await response.text().catch(() => '');
  throw new Error(detail === '' ? `HTTP ${response.status}` : detail);
};

/**
 * Runs an engine command. In the desktop app it runs in-process; in a plain browser (development only)
 * the Vite proxy sends it to a Sabiá server started without sign-in.
 */
export async function call<T>(
  name: string,
  schema: z.ZodType<T>,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (inTauri) {
    return schema.parse(await invoke('cmd', { name, payload: args }));
  }
  const response = await fetch(`/api/cmd/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    return await fail(response);
  }
  const text = await response.text();
  return schema.parse(text === '' ? null : JSON.parse(text));
}

/** A song's audio as bytes, whether it sits in a bundle or in the library folder. */
export async function fetchMedia(path: string): Promise<ArrayBuffer> {
  if (inTauri) {
    return await invoke<ArrayBuffer>('read_media', { path });
  }
  const response = await fetch(`/api/asset?path=${encodeURIComponent(path)}`);
  if (!response.ok) {
    return await fail(response);
  }
  return await response.arrayBuffer();
}

export async function pickFolder(title: string): Promise<string | null> {
  if (inTauri) {
    return await open({ directory: true, title });
  }
  return window.prompt(title);
}

export async function exportSong(fileHash: string, folder: string): Promise<string> {
  if (!inTauri) {
    throw new Error('A exportação só está disponível no aplicativo.');
  }
  return await invoke<string>('export_song', { fileHash, folder });
}

export async function loadSongs(search: string, skip: number, take: number) {
  const params = {
    search: search === '' ? null : search,
    filters: {
      artist: null,
      album: null,
      genre: null,
      playlist: null,
      query: null,
      status: null,
      transcript_source: null,
      search: null,
      folder: null,
    },
    sort: null,
    skip,
    take,
  };
  return await call('load_songs', songPageSchema, { params });
}

/** The song as the engine now has it, for after something changed it behind the editor's back. */
export async function loadSong(fileHash: string): Promise<Song | undefined> {
  const songs = await call('load_songs_by_hashes', z.array(songSchema), { fileHashes: [fileHash] });
  return songs[0];
}

/** Listens to a progress event from the engine; in a plain browser (development) there are none. */
export async function onEngineEvent<T>(
  name: string,
  schema: z.ZodType<T>,
  handler: (payload: T) => void,
): Promise<() => void> {
  if (!inTauri) {
    return () => undefined;
  }
  return await listen(name, (event) => {
    const parsed = schema.safeParse(event.payload);
    if (parsed.success) {
      handler(parsed.data);
    }
  });
}

/** Saves lyrics as a `.lrc` or `.ttml` file the user names: a save dialog in the app, a download in a browser. */
export async function saveLyricsFile(
  name: string,
  extension: 'lrc' | 'ttml',
  content: string,
): Promise<string | null> {
  const fileName = `${name.replace(/[\\/:*?"<>|]/g, '_')}.${extension}`;
  if (inTauri) {
    const path = await save({
      defaultPath: fileName,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (path === null) {
      return null;
    }
    await invoke('save_text_file', { path, content });
    return path;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(link.href);
  return fileName;
}
