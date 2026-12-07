import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { appDataDir } from '@tauri-apps/api/path';
import { confirm as confirmDialog, open, save } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { z } from 'zod';

import packageInfo from '../package.json';
import { songPageSchema, songSchema, type Song } from './types';
import { releasesSchema, type Update, latestStudio } from './update';

const inTauri = '__TAURI_INTERNALS__' in window;

const fail = async (response: Response): Promise<never> => {
  const detail = await response.text().catch(() => '');
  throw new Error(detail === '' ? `HTTP ${response.status}` : detail);
};

/**
 * Runs an engine command. In the desktop app it runs in-process; in a plain browser (development only)
 * the Vite proxy sends it to a Sabiá server started without sign-in.
 */
/** Native yes/no question; the webview's own `window.confirm` does not wait for the answer. */
export const confirmAction = (message: string): Promise<boolean> =>
  confirmDialog(message, { kind: 'warning' });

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

export async function loadSongs(
  search: string,
  skip: number,
  take: number,
  status: string | null = null,
) {
  const params = {
    search: search === '' ? null : search,
    filters: {
      artist: null,
      album: null,
      genre: null,
      playlist: null,
      query: null,
      status,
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

/** This program's version: the app's own in the desktop build, the package's in a browser. */
export async function appVersion(): Promise<string> {
  return inTauri ? await getVersion() : packageInfo.version;
}

/** Where the app keeps its library, cache and models; null in a browser. */
export async function dataFolder(): Promise<string | null> {
  return inTauri ? await appDataDir() : null;
}

/** The newest published Studio release, or null when none has been published. */
export async function checkForUpdate(): Promise<Update | null> {
  if (inTauri) {
    return latestStudio(releasesSchema.parse(await invoke('fetch_releases')));
  }
  const response = await fetch(
    'https://api.github.com/repos/AndrewArmstrong-CNB/Sabia/releases?per_page=30',
  );
  if (!response.ok) {
    return await fail(response);
  }
  return latestStudio(releasesSchema.parse(await response.json()));
}

/** Opens a release page in the browser; only pages of this project are opened. */
export async function openReleasePage(url: string): Promise<void> {
  if (!url.startsWith('https://github.com/AndrewArmstrong-CNB/Sabia/')) {
    throw new Error('Endereço inesperado.');
  }
  if (inTauri) {
    await openUrl(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

const configSchema = z.record(z.string(), z.unknown());

export const loadConfig = () => call('load_config', configSchema);

/** Changes some settings and leaves the rest of the saved configuration as it is. */
export async function saveConfigPatch(patch: Record<string, unknown>): Promise<void> {
  const config = await loadConfig();
  await call('save_config', z.unknown(), { config: { ...config, ...patch } });
}
