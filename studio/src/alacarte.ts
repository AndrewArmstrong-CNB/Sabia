import { invoke } from '@tauri-apps/api/core';

import { loadConfig, loadSongs } from './api';
import { sameSong } from './server';
import type { Song } from './types';

export const ALACARTE_MISSING =
  'O Alacarte não está configurado. Em Configurações, informe a URL e o token do servidor para baixar músicas.';

/** Whether the Alacarte server's address and token are both saved. */
export async function alacarteConfigured(): Promise<boolean> {
  const config = await loadConfig();
  return [config.alacarte_url, config.alacarte_token].every(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
}

type Wanted = { title: string; artist: string; album: string };

/** Has the Alacarte server download the song; it reaches the music folder later, by sync. */
export async function requestFromAlacarte(song: Wanted): Promise<void> {
  await invoke('alacarte_request', { title: song.title, artist: song.artist, album: song.album });
}

const FIND_PAGE = 50;
const WAIT_TRIES = 150;
const WAIT_MS = 2000;
/** A scan every this many tries: a file that arrives by sync is not noticed until the folder is read again. */
const RESCAN_EVERY = 30;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The song of the music folder with this title and artist, if there is one. */
export async function findInLibrary(wanted: Wanted): Promise<Song | undefined> {
  const page = await loadSongs(wanted.title, 0, FIND_PAGE);
  return page.processed.find((song) => sameSong(song, wanted));
}

/** Waits for the song to reach the music folder and be scanned; a synced folder can take minutes, so it gives up after five. */
// ponytail: each rescan restarts the scan, so a library that takes over a minute to scan could starve this.
export async function waitForInLibrary(wanted: Wanted, tries = WAIT_TRIES): Promise<Song> {
  const found = await findInLibrary(wanted);
  if (found !== undefined) {
    return found;
  }
  if (tries <= 1) {
    throw new Error('A música não chegou à pasta de músicas. Confira a sincronização.');
  }
  if ((WAIT_TRIES - tries) % RESCAN_EVERY === RESCAN_EVERY - 1) {
    await invoke('rescan_library');
  }
  await sleep(WAIT_MS);
  return await waitForInLibrary(wanted, tries - 1);
}
