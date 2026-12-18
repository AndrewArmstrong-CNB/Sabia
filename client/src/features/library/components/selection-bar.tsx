import { useQueryClient } from '@tanstack/react-query';
import { LanguagesIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { deleteSong } from '@/bridge/song-flags';
import { useSongSelection } from '@/features/library/selection/use-song-selection';
import { PlaylistActions } from '@/features/playlists/playlist-actions';
import { t } from '@/i18n';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/shared/components/ui/alert-dialog';
import { Button } from '@/shared/components/ui/button';
import { MENU, SONG_FLAGS, SONGS, SONGS_META } from '@/shared/query-keys';
import type { Song } from '@/types/Song';

import { SetLanguageDialog } from './set-language-dialog';

/** Deletes one song after another, so a failure in the middle still reports what was removed. */
const deleteAll = async (
  hashes: readonly string[],
): Promise<{ removed: number; failed: number }> => {
  let removed = 0;
  let failed = 0;
  for (const hash of hashes) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- the server removes files one at a time
      await deleteSong(hash);
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  return { removed, failed };
};

export const SelectionBar = ({ songs }: { songs: readonly Song[] }) => {
  const { picked, pickAll, clear, stop } = useSongSelection();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [settingLanguage, setSettingLanguage] = useState(false);
  const [working, setWorking] = useState(false);

  const remove = async () => {
    setConfirming(false);
    setWorking(true);
    const { removed, failed } = await deleteAll([...picked]);
    setWorking(false);
    for (const key of [SONGS, SONGS_META, MENU, SONG_FLAGS]) {
      void queryClient.invalidateQueries({ queryKey: key });
    }
    if (removed > 0) {
      toast.success(t('library.selection.deleted', { count: removed }));
    }
    if (failed > 0) {
      toast.error(t('library.selection.deleteFailed', { count: failed }));
    }
    clear();
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
      <span className="font-medium">{t('library.selection.count', { count: picked.size })}</span>
      <Button variant="ghost" size="sm" onClick={() => pickAll(songs)}>
        {t('library.selection.selectAll', { count: songs.length })}
      </Button>
      <Button variant="ghost" size="sm" disabled={picked.size === 0} onClick={clear}>
        {t('library.selection.clear')}
      </Button>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <PlaylistActions picked={picked} onDone={clear} />
        <Button
          variant="outline"
          size="sm"
          disabled={picked.size === 0 || working}
          onClick={() => setSettingLanguage(true)}
        >
          <LanguagesIcon />
          {t('library.selection.setLanguage')}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={picked.size === 0 || working}
          onClick={() => setConfirming(true)}
        >
          <Trash2Icon />
          {t('library.selection.delete')}
        </Button>
        <Button variant="outline" size="sm" onClick={stop}>
          <XIcon />
          {t('library.selection.done')}
        </Button>
      </div>

      {settingLanguage ? (
        <SetLanguageDialog
          hashes={[...picked]}
          onClose={() => setSettingLanguage(false)}
          onDone={() => {
            setSettingLanguage(false);
            clear();
          }}
        />
      ) : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('library.selection.deleteTitle', { count: picked.size })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('library.selection.deleteDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              {t('songFlags.deleteConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
