import { loadConfig, loadSongs } from './api';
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

/** Downloads a song through the Alacarte server into the library and returns the file's path. */
export function downloadWithAlacarte(_query: string): Promise<string> {
  return Promise.reject(new Error('O download pelo Alacarte ainda não foi implementado.'));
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
