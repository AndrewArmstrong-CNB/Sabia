import type { LibraryMenuFilters } from '@/types/LibraryMenuFilters';
import type { LibraryMenuItem } from '@/types/LibraryMenuItem';

export type LibraryMenuSection =
  | 'hot'
  | 'no_metadata'
  | 'artists'
  | 'albums'
  | 'genres'
  | 'languages'
  | 'playlists'
  | 'folders';

export const EMPTY_LIBRARY_FILTER: LibraryMenuFilters = {
  artist: null,
  album: null,
  genre: null,
  language: null,
  playlist: null,
  query: null,
  status: null,
  transcript_source: null,
  search: null,
  folder: null,
};

const HOT_FILTERS: Record<string, LibraryMenuFilters> = {
  all: { ...EMPTY_LIBRARY_FILTER },
  videos: { ...EMPTY_LIBRARY_FILTER, query: 'videos' },
  usdx: { ...EMPTY_LIBRARY_FILTER, query: 'usdx' },
};

const NO_METADATA_FILTERS: Record<string, LibraryMenuFilters> = {
  unknown_artist: { ...EMPTY_LIBRARY_FILTER, artist: 'unknown_artist' },
  unknown_album: { ...EMPTY_LIBRARY_FILTER, album: 'unknown_album' },
};

const FILTER_FIELD_BY_SECTION = {
  artists: 'artist',
  albums: 'album',
  genres: 'genre',
  languages: 'language',
  playlists: 'playlist',
  folders: 'folder',
} as const satisfies Record<
  Exclude<LibraryMenuSection, 'hot' | 'no_metadata'>,
  keyof LibraryMenuFilters
>;

export function libraryFilterFromMenuSelection(
  section: LibraryMenuSection,
  item: LibraryMenuItem,
): LibraryMenuFilters {
  if (section === 'hot') {
    return HOT_FILTERS[item.value] ?? EMPTY_LIBRARY_FILTER;
  }
  if (section === 'no_metadata') {
    return NO_METADATA_FILTERS[item.value] ?? EMPTY_LIBRARY_FILTER;
  }
  return { ...EMPTY_LIBRARY_FILTER, [FILTER_FIELD_BY_SECTION[section]]: item.value };
}

export function libraryFiltersEqual(a: LibraryMenuFilters, b: LibraryMenuFilters): boolean {
  return (
    a.artist === b.artist &&
    a.album === b.album &&
    a.genre === b.genre &&
    a.language === b.language &&
    a.playlist === b.playlist &&
    a.folder === b.folder &&
    a.query === b.query
  );
}

export function isLibraryMenuItemActive(
  section: LibraryMenuSection,
  item: LibraryMenuItem,
  current: LibraryMenuFilters,
): boolean {
  return libraryFiltersEqual(current, libraryFilterFromMenuSelection(section, item));
}
