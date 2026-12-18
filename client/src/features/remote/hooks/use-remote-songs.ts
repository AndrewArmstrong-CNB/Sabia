import { useQuery } from '@tanstack/react-query';

import { loadSongs } from '@/bridge/songs';
import { SONGS } from '@/shared/query-keys';
import type { LibraryMenuFilters } from '@/types/LibraryMenuFilters';

export type RemoteSongFilter = {
  search?: string;
  artist?: string;
  genre?: string;
  playlist?: string;
};

const buildFilters = (filter: RemoteSongFilter): LibraryMenuFilters => ({
  artist: filter.artist ?? null,
  album: null,
  genre: filter.genre ?? null,
  language: null,
  playlist: filter.playlist ?? null,
  query: null,
  // Only analyzed songs can be queued, so don't offer the rest.
  status: 'analyzed',
  transcript_source: null,
  search: null,
  folder: null,
});

/** Finished songs matching a search term, artist or genre. */
export function useRemoteSongs(filter: RemoteSongFilter, take: number, enabled = true) {
  return useQuery({
    queryKey: [...SONGS, 'remote', filter, take],
    queryFn: () =>
      loadSongs({
        search: filter.search ?? '',
        filters: buildFilters(filter),
        sort: null,
        skip: 0,
        take,
      }),
    enabled,
    // Keep the previous page on screen while the next term loads.
    keepPreviousData: true,
  });
}
