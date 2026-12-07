import { atom, useAtom } from 'jotai';

import type { Song } from '@/types/Song';

export type ClearCacheTarget = 'videos';

export type DialogMode =
  | 'create-profile'
  | 'select-profile'
  | 'leaderboards'
  | 'about'
  | 'song-requests'
  | 'flagged-songs'
  | 'playlists'
  | 'clear-playback-queue'
  | 'folder-source-confirm'
  | 'jellyfin-connect'
  | 'navidrome-connect'
  | 'plex-connect'
  | { mode: 'edit-metadata'; song: Song }
  | { mode: 'view-lyrics'; song: Song }
  | { mode: 'flag-song'; song: Song }
  | { mode: 'delete-song'; song: Song }
  | { mode: 'song-leaderboard'; song: Song }
  | { mode: 'clear-cache'; target: ClearCacheTarget }
  | null;

const dialogAtom = atom<DialogMode>(null);

export const useDialog = () => {
  const [mode, setMode] = useAtom(dialogAtom);

  return {
    mode,
    setMode,
    close: () => setMode(null),
  };
};
