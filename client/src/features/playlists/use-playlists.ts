import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { loadManagedPlaylists } from '@/bridge/playlists';
import { MENU, PLAYLISTS, SONGS, SONGS_META } from '@/shared/query-keys';

export const usePlaylists = () =>
  useQuery({
    queryKey: PLAYLISTS,
    queryFn: loadManagedPlaylists,
    staleTime: 30_000,
  });

/** Refreshes everything a playlist change shows up in: the sidebar menu and the song lists. */
export const useRefreshPlaylists = () => {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [PLAYLISTS, MENU, SONGS, SONGS_META]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  }, [queryClient]);
};
