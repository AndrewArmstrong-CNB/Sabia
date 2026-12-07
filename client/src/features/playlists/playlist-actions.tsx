import { ListPlusIcon, ListXIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { createPlaylist, updatePlaylist } from '@/bridge/playlists';
import { useLibraryFilter } from '@/features/menu/hooks/use-library-filter';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/components/ui/dropdown-menu';
import { Input } from '@/shared/components/ui/input';

import { usePlaylists, useRefreshPlaylists } from './use-playlists';

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Adds the picked songs (file hashes) to a playlist, or to a new one; or takes them off the open one. */
export const PlaylistActions = ({
  picked,
  onDone,
}: {
  picked: ReadonlySet<string>;
  onDone: () => void;
}) => {
  const { data } = usePlaylists();
  const refresh = useRefreshPlaylists();
  const { playlist: openPlaylist } = useLibraryFilter();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const playlists = data?.playlists ?? [];
  const open = playlists.find((playlist) => playlist.id === openPlaylist);

  const run = async (work: () => Promise<unknown>, success: string) => {
    try {
      await work();
      refresh();
      toast.success(success);
      onDone();
    } catch (error) {
      toast.error(t('playlists.saveFailed', { error: errorText(error) }));
    }
  };

  const addTo = (id: string, playlistName: string, current: readonly string[]) =>
    run(
      () => updatePlaylist(id, { fileHashes: [...new Set([...current, ...picked])] }),
      t('playlists.added', { count: picked.size, name: playlistName }),
    );

  const createWith = async () => {
    const clean = name.trim();
    if (clean === '') {
      return;
    }
    setNaming(false);
    setName('');
    await run(
      () => createPlaylist(clean, [...picked]),
      t('playlists.added', { count: picked.size, name: clean }),
    );
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={picked.size === 0}>
            <ListPlusIcon />
            {t('playlists.addTo')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-72 min-w-56 overflow-y-auto">
          <DropdownMenuLabel>{t('playlists.addTo')}</DropdownMenuLabel>
          {playlists.map((playlist) => (
            <DropdownMenuItem
              key={playlist.id}
              onClick={() => void addTo(playlist.id, playlist.name, playlist.fileHashes)}
            >
              {playlist.name}
            </DropdownMenuItem>
          ))}
          {playlists.length > 0 ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onClick={() => setNaming(true)}>
            {t('playlists.newFromSelection')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {open === undefined ? null : (
        <Button
          variant="outline"
          size="sm"
          disabled={picked.size === 0}
          onClick={() =>
            void run(
              () =>
                updatePlaylist(open.id, {
                  fileHashes: open.fileHashes.filter((hash) => !picked.has(hash)),
                }),
              t('playlists.removed', { count: picked.size, name: open.name }),
            )
          }
        >
          <ListXIcon />
          {t('playlists.removeFromOpen')}
        </Button>
      )}

      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('playlists.newFromSelection')}</DialogTitle>
          </DialogHeader>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void createWith();
            }}
          >
            <Input
              autoFocus
              value={name}
              maxLength={80}
              placeholder={t('playlists.newPlaceholder')}
              aria-label={t('playlists.newPlaceholder')}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={name.trim() === ''}>
              {t('playlists.create')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};
