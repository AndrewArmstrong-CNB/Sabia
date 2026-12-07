import { useQuery } from '@tanstack/react-query';

import { loadSongFlags } from '@/bridge/song-flags';
import { SONG_FLAGS } from '@/shared/query-keys';

export const useSongFlags = () =>
  useQuery({
    queryKey: SONG_FLAGS,
    queryFn: loadSongFlags,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
