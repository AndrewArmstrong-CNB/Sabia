import type { AudioPaths } from '@/types/Transcript';

import {
  ensureMp3Stems as rawEnsureMp3Stems,
  ensurePlayableSourceVideo as rawEnsurePlayableSourceVideo,
  exportSongNge as invokeExportSongNge,
  fetchPixabayVideos as rawFetchPixabayVideos,
  getAudioPaths as rawGetAudioPaths,
  loadTranscript as rawLoadTranscript,
  onPixabayVideoDownloaded as rawOnPixabayVideoDownloaded,
  onStemsReady as rawOnStemsReady,
} from './playback-commands';

export type { PixabayVideoDownloaded, StemsReadyEvent } from './playback-commands';

export type PlaybackAdapter = {
  /** Build a fetchable URL for an absolute filesystem path returned by core. */
  toMediaUrl(absolutePath: string): string;
  /** Stem URLs for a song, already encoded for the asset route. */
  getAudioPaths(fileHash: string): Promise<AudioPaths>;
};

/**
 * Wraps a server-side absolute path in the asset proxy so the browser can
 * fetch it through the same origin without leaking filesystem layout. The
 * server canonicalises and rejects anything outside the data dir.
 */
const toMediaUrl = (absolutePath: string): string =>
  `/api/asset?path=${encodeURIComponent(absolutePath)}`;

export const playbackAdapter: PlaybackAdapter = {
  toMediaUrl,
  async getAudioPaths(fileHash) {
    // Resolve the server-side path so the URL encodes the active key/tempo
    // variant. A stable `/media/<hash>/<kind>` route would let the browser
    // cache the response and replay the original stems after a shift.
    const paths = await rawGetAudioPaths(fileHash);
    return {
      instrumental: toMediaUrl(paths.instrumental),
      vocals: paths.vocals === null ? null : toMediaUrl(paths.vocals),
    };
  },
};

export const exportSongNge = async (fileHash: string): Promise<void> => {
  const path = await invokeExportSongNge(fileHash);
  const anchor = document.createElement('a');
  anchor.href = `${toMediaUrl(path)}&download=true`;
  anchor.download = path.split(/[/\\]/).pop() ?? 'song.nge';
  anchor.hidden = true;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
};

export const loadTranscript = rawLoadTranscript;
export const ensureMp3Stems = rawEnsureMp3Stems;
export const ensurePlayableSourceVideo = rawEnsurePlayableSourceVideo;
export const fetchPixabayVideos = rawFetchPixabayVideos;
export const onStemsReady = rawOnStemsReady;
export const onPixabayVideoDownloaded = rawOnPixabayVideoDownloaded;
