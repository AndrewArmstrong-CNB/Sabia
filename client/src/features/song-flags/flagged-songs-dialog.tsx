import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { closeSongFlag, deleteSong, type SongFlag } from '@/bridge/song-flags';
import { useDialog } from '@/features/menu/hooks/use-dialog';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { MENU, SONG_FLAGS, SONGS, SONGS_META } from '@/shared/query-keys';

import { REASON_LABEL } from './reason-labels';
import { useSongFlags } from './use-song-flags';

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const FlagRow = ({ flag }: { flag: SongFlag }) => {
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: SONG_FLAGS });
  };

  const close = async (action: 'resolve' | 'dismiss') => {
    try {
      await closeSongFlag(flag.id, action);
      refresh();
    } catch (error) {
      toast.error(t('songFlags.closeFailed', { error: errorText(error) }));
    }
  };

  const remove = async () => {
    try {
      await deleteSong(flag.fileHash);
      void queryClient.invalidateQueries({ queryKey: SONGS });
      void queryClient.invalidateQueries({ queryKey: SONGS_META });
      void queryClient.invalidateQueries({ queryKey: MENU });
      refresh();
      toast.success(t('songFlags.deleted', { title: flag.title }));
    } catch (error) {
      toast.error(t('songFlags.deleteFailed', { error: errorText(error) }));
      setConfirmDelete(false);
    }
  };

  return (
    <li className="rounded-md border border-border p-3 text-xs">
      <p className="truncate font-medium">
        {flag.artist === '' ? flag.title : `${flag.artist} - ${flag.title}`}
      </p>
      <p className="mt-1">
        {t(REASON_LABEL[flag.reason])}{' '}
        <span className="text-muted-foreground">
          {t('songFlags.reportedBy', { name: flag.flaggedBy })}
        </span>
      </p>
      {flag.note === '' ? null : <p className="mt-1 break-words">{flag.note}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => void close('resolve')}>
          {t('songFlags.resolve')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void close('dismiss')}>
          {t('songFlags.dismiss')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={confirmDelete ? 'destructive' : 'ghost'}
          className="ml-auto"
          onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
          onBlur={() => setConfirmDelete(false)}
        >
          {confirmDelete ? t('songFlags.confirmDelete') : t('songFlags.action.delete')}
        </Button>
      </div>
    </li>
  );
};

export const FlaggedSongsDialog = () => {
  const { mode, close } = useDialog();
  const { data } = useSongFlags();
  const open = data?.flags.filter((flag) => flag.status === 'open') ?? [];

  return (
    <Dialog open={mode === 'flagged-songs'} onOpenChange={close}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('songFlags.flaggedTitle')}</DialogTitle>
          <DialogDescription>{t('songFlags.flaggedDescription')}</DialogDescription>
        </DialogHeader>
        {open.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('songFlags.noneOpen')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {open.map((flag) => (
              <FlagRow key={flag.id} flag={flag} />
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
};
