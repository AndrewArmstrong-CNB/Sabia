import type { ReactNode } from 'react';

import { type TranslationKey } from '@/i18n';
import { Stars } from '@/shared/components/shared/stars';
import { formatSeconds } from '@/shared/utils/format-duration';
import type { Song } from '@/types/Song';
import type { SongSortColumn } from '@/types/SongSortColumn';

import { AlbumArt } from '../song/album-art';
import { LanguageBadge, NgeBadge } from '../song/language-badge';
import { SongQuickActions } from '../song/song-quick-actions';
import type { SongListActions } from './types';

export type SongColumn = {
  id: string;
  header: TranslationKey;
  headerClassName?: string;
  sortColumn?: SongSortColumn;
  thClassName: string;
  tdClassName: string;
  cell: (song: Song, bestScore?: number, actions?: SongListActions) => ReactNode;
};

export const SONG_COLUMNS: SongColumn[] = [
  {
    id: 'thumbnail',
    header: 'library.songList.songColumns.cover',
    headerClassName: 'sr-only',
    thClassName: 'song-table-thumbnail px-2 py-2 font-medium',
    tdClassName: 'song-table-thumbnail py-1.5 pr-2 pl-2',
    cell: (song) => (
      <AlbumArt
        song={song}
        className="size-10 rounded-md"
        fallbackIconClassName="size-5"
        showVideoBadge
      />
    ),
  },
  {
    id: 'song',
    header: 'library.columns.song',
    sortColumn: 'title',
    thClassName: 'song-table-song px-2 py-2 font-medium',
    tdClassName: 'song-table-song px-2 py-2 align-middle font-medium',
    cell: (song, bestScore) => (
      <div className="min-w-0">
        <div className="flex h-5 min-w-0 items-center gap-2">
          <span className="min-w-0 truncate leading-5">{song.title}</span>
          <LanguageBadge language={song.language} />
          <NgeBadge song={song} />
        </div>
        {bestScore === undefined ? null : <Stars score={bestScore} size="sm" className="mt-0.5" />}
      </div>
    ),
  },
  {
    id: 'band',
    header: 'library.columns.artist',
    sortColumn: 'artist',
    thClassName: 'song-table-band px-2 py-2 font-medium',
    tdClassName: 'song-table-band px-2 py-2 text-muted-foreground',
    cell: (song) => <span className="block truncate">{song.artist || '—'}</span>,
  },
  {
    id: 'album',
    header: 'library.columns.album',
    sortColumn: 'album',
    thClassName: 'song-table-album px-2 py-2 font-medium',
    tdClassName: 'song-table-album px-2 py-2 text-muted-foreground',
    cell: (song) => <span className="block truncate">{song.album || '—'}</span>,
  },
  {
    id: 'genre',
    header: 'library.columns.genre',
    thClassName: 'song-table-genre px-2 py-2 font-medium',
    tdClassName: 'song-table-genre px-2 py-2 text-muted-foreground',
    cell: (song) => <span className="block truncate">{song.genre ?? '—'}</span>,
  },
  {
    id: 'duration',
    header: 'library.columns.duration',
    sortColumn: 'duration',
    thClassName: 'song-table-duration px-2 py-2 font-medium',
    tdClassName:
      'song-table-duration px-2 py-2 font-variant-numeric tabular-nums text-muted-foreground',
    cell: (song) => formatSeconds(song.duration_secs),
  },
  {
    id: 'actions',
    header: 'common.actions.label',
    headerClassName: 'sr-only',
    thClassName: 'song-table-actions px-2 py-2',
    tdClassName: 'song-table-actions px-2 py-2 text-right',
    cell: (song, _bestScore, actions) =>
      actions === undefined ? null : <SongQuickActions song={song} {...actions} />,
  },
];
