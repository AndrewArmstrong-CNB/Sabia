import { CheckSquareIcon, Grid2X2Icon, ListIcon, ListMusicIcon } from 'lucide-react';
import { useRef } from 'react';

import { useSongSelection } from '@/features/library/selection/use-song-selection';
import { useSearch } from '@/features/menu/hooks/use-search';
import { useMenuFocus } from '@/features/menu/providers/menu-focus-context';
import { PlayPlaylistButton } from '@/features/playlists/play-playlist-button';
import { useSongFlags } from '@/features/song-flags/use-song-flags';
import { t, tp } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import { SidebarTrigger } from '@/shared/components/ui/sidebar';
import { cn } from '@/shared/utils/cn';

import { BulkActionsMenu } from './bulk-actions-menu';

const DEBOUNCE_MS = 500;
export type SongListView = 'table' | 'grid';

type LibraryToolbarProps = {
  view: SongListView;
  queueCount: number;
  onOpenQueue: () => void;
  onViewChange: (view: SongListView) => void;
  isSavingView?: boolean;
};

export const LibraryToolbar = ({
  view,
  queueCount,
  onOpenQueue,
  onViewChange,
  isSavingView,
}: LibraryToolbarProps) => {
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { search, setSearch } = useSearch();
  const { focus } = useMenuFocus();
  const { selecting, start, stop } = useSongSelection();
  const { data: flags } = useSongFlags();
  const focusRing = (index: number) =>
    focus.active &&
    focus.panel === 'songList' &&
    focus.actionsFocused &&
    focus.actionsIndex === index &&
    'ring-2 ring-primary';

  const handleChange = (value: string) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setSearch(value), DEBOUNCE_MS);
  };

  return (
    <div className="grid w-full grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-center gap-2">
        <SidebarTrigger variant="outline" size="icon" className="shrink-0 md:hidden" />
        <Input
          defaultValue={search}
          onChange={({ target: { value } }) => handleChange(value)}
          className="min-w-0 flex-1"
          placeholder={t('library.libraryToolbar.searchSongs')}
          aria-label={t('library.libraryToolbar.searchSongs')}
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        <PlayPlaylistButton />
        <Button
          variant="outline"
          size="icon"
          className={cn('relative', focusRing(0))}
          data-actions-index="0"
          onClick={onOpenQueue}
          aria-label={tp('library.toolbar.openQueue', queueCount)}
          title={t('library.libraryToolbar.playbackQueue')}
        >
          <ListMusicIcon />
          {queueCount > 0 ? (
            <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground">
              {queueCount}
            </span>
          ) : null}
        </Button>
        {flags?.admin === true ? (
          <Button
            variant={selecting ? 'secondary' : 'outline'}
            size="icon"
            onClick={selecting ? stop : start}
            aria-pressed={selecting}
            aria-label={t('library.selection.toggle')}
            title={t('library.selection.toggle')}
          >
            <CheckSquareIcon />
          </Button>
        ) : null}
        <BulkActionsMenu />
        <fieldset
          className="flex shrink-0 rounded-md border bg-input/20 p-0.5"
          aria-label={t('library.libraryToolbar.songListView')}
        >
          <Button
            variant={view === 'table' ? 'secondary' : 'ghost'}
            size="icon-sm"
            className={cn(focusRing(2))}
            data-actions-index="2"
            disabled={isSavingView}
            onClick={() => onViewChange('table')}
            aria-label={t('library.libraryToolbar.tableView')}
            aria-pressed={view === 'table'}
            title={t('library.libraryToolbar.tableView')}
          >
            <ListIcon />
          </Button>
          <Button
            variant={view === 'grid' ? 'secondary' : 'ghost'}
            size="icon-sm"
            className={cn(focusRing(3))}
            data-actions-index="3"
            disabled={isSavingView}
            onClick={() => onViewChange('grid')}
            aria-label={t('library.libraryToolbar.cardGridView')}
            aria-pressed={view === 'grid'}
            title={t('library.libraryToolbar.cardGridView')}
          >
            <Grid2X2Icon />
          </Button>
        </fieldset>
      </div>
    </div>
  );
};
