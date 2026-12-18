import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { getPreloadedSongsMeta, loadSongs, loadSongsMeta } from '@/bridge/songs';
import { useLibraryFilter } from '@/features/menu/hooks/use-library-filter';
import { useSearch } from '@/features/menu/hooks/use-search';
import { useConfig } from '@/shared/config/use-config';
import { SONGS, SONGS_META, MENU } from '@/shared/query-keys';
import type { LibraryMenuFilters } from '@/types/LibraryMenuFilters';
import type { LoadSongsParams } from '@/types/LoadSongsParams';
import type { SongsMeta } from '@/types/SongsMeta';

const PAGE_SIZE = 25;
const DEFAULT_REFETCH_INTERVAL = 2500;

type RawLibraryFilter = Pick<
  ReturnType<typeof useLibraryFilter>,
  'artist' | 'album' | 'genre' | 'language' | 'playlist' | 'folder' | 'query'
>;

const buildLibraryMenuFilters = (filter: RawLibraryFilter): LibraryMenuFilters => ({
  artist: filter.artist ?? null,
  album: filter.album ?? null,
  genre: filter.genre ?? null,
  language: filter.language ?? null,
  playlist: filter.playlist ?? null,
  folder: filter.folder,
  query: filter.query ?? null,
  // Songs that are not finished are not shown: this app plays songs, it does not make them.
  status: 'analyzed',
  transcript_source: null,
  search: null,
});

export const useSongsMeta = () => {
  const queryClient = useQueryClient();
  const [prevMatched, setPrevMatched] = useState(true);
  const preloaded = getPreloadedSongsMeta();

  return useQuery({
    queryKey: SONGS_META,
    queryFn: loadSongsMeta,
    refetchInterval: DEFAULT_REFETCH_INTERVAL,
    ...(preloaded !== undefined ? { initialData: preloaded } : {}),
    onSuccess: ({ count, processed_count }: SongsMeta) => {
      if (count !== processed_count) {
        setPrevMatched(false);
        void queryClient.invalidateQueries({ queryKey: SONGS });
        void queryClient.invalidateQueries({ queryKey: MENU });
      } else {
        if (!prevMatched) {
          setPrevMatched(true);
          void queryClient.invalidateQueries({ queryKey: SONGS });
          void queryClient.invalidateQueries({ queryKey: MENU });
        }
      }
    },
  });
};

export const useSongs = () => {
  const { data: config } = useConfig();
  const { search } = useSearch();
  const filter = useLibraryFilter();
  const { artist, album, genre, language, playlist, folder, query } = filter;
  const sort = config?.song_list_sort ?? [];

  return useInfiniteQuery({
    queryKey: [...SONGS, search, artist, album, genre, language, playlist, folder, query, sort],
    queryFn: ({ pageParam = 0 }: { pageParam?: number }) => {
      const params: LoadSongsParams = {
        search: search || null,
        filters: buildLibraryMenuFilters(filter),
        sort: sort.length === 0 ? null : sort,
        skip: pageParam,
        take: PAGE_SIZE,
      };
      return loadSongs(params);
    },
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.processed.length, 0);
      return loaded < lastPage.processed_count ? loaded : undefined;
    },
  });
};
