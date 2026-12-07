import { invoke } from '@tauri-apps/api/core';

import { loadSongs } from './api';
import type { Song } from './types';

const inTauri = '__TAURI_INTERNALS__' in window;

const needApp = (): void => {
  if (!inTauri) {
    throw new Error('O SpotDL só funciona no aplicativo do Studio.');
  }
};

export async function spotdlInstalled(): Promise<boolean> {
  return inTauri ? await invoke<boolean>('spotdl_status') : false;
}

/** Adds SpotDL to the AI components. Takes a minute or two. */
export async function installSpotdl(): Promise<void> {
  needApp();
  await invoke('spotdl_install');
}

/** Downloads a song into the library (or into a request's folder) and returns the file's path. */
export async function downloadWithSpotdl(query: string, requestId?: string): Promise<string> {
  needApp();
  return await invoke<string>('spotdl_download', { query, requestId: requestId ?? null });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const sameFile = (left: string, right: string): boolean =>
  left.replaceAll('\\', '/').toLowerCase() === right.replaceAll('\\', '/').toLowerCase();

/** The scanner adds a downloaded file to the library on its own; waits until it shows up as a song. */
export async function waitForFile(path: string, tries = 90): Promise<Song> {
  const stem =
    path
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.[^.]+$/, '') ?? '';
  const page = await loadSongs(stem, 0, 50);
  const found = page.processed.find((song) => sameFile(song.path, path));
  if (found !== undefined) {
    return found;
  }
  if (tries <= 1) {
    throw new Error('A música baixada não apareceu na biblioteca.');
  }
  await sleep(1000);
  return await waitForFile(path, tries - 1);
}
