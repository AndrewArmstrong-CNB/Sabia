import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import {
  closeSongFlag,
  deleteSong,
  FLAG_REASONS,
  flagSong,
  type FlagReason,
} from '@/bridge/song-flags';
import { useDialog, type DialogMode } from '@/features/menu/hooks/use-dialog';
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Field, FieldGroup } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';
import { Textarea } from '@/shared/components/ui/textarea';
import { MENU, SONG_FLAGS, SONGS, SONGS_META } from '@/shared/query-keys';
import type { Song } from '@/types/Song';

import { REASON_LABEL } from './reason-labels';
import { useSongFlags } from './use-song-flags';

const MAX_NOTE = 500;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const songOf = (mode: DialogMode, kind: 'flag-song' | 'delete-song'): Song | null =>
  mode !== null &&
  typeof mode === 'object' &&
  (mode.mode === 'flag-song' || mode.mode === 'delete-song') &&
  mode.mode === kind
    ? mode.song
    : null;

const FlagForm = ({ song, onClose }: { song: Song; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const { data } = useSongFlags();
  const [reason, setReason] = useState<FlagReason>('wrong_lyrics');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const openFlags = (data?.flags ?? []).filter(
    (flag) => flag.fileHash === song.file_hash && flag.status === 'open',
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: SONG_FLAGS });

  const send = async () => {
    setSending(true);
    try {
      await flagSong(song.file_hash, reason, note.trim());
      void refresh();
      toast.success(t('songFlags.sent'));
      onClose();
    } catch (error) {
      toast.error(t('songFlags.sendFailed', { error: errorText(error) }));
      setSending(false);
    }
  };

  const close = async (id: string, action: 'resolve' | 'dismiss') => {
    try {
      await closeSongFlag(id, action);
      void refresh();
    } catch (error) {
      toast.error(t('songFlags.closeFailed', { error: errorText(error) }));
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('songFlags.title')}</DialogTitle>
        <p className="truncate text-xs text-muted-foreground">
          {song.artist === '' ? song.title : `${song.artist} - ${song.title}`}
        </p>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <Label htmlFor="song-flag-reason">{t('songFlags.reasonLabel')}</Label>
          <select
            id="song-flag-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value as FlagReason)}
            className="h-8 w-full rounded-md border border-input bg-input/20 px-2 text-xs dark:bg-input/30"
          >
            {FLAG_REASONS.map((value) => (
              <option key={value} value={value}>
                {t(REASON_LABEL[value])}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <Label htmlFor="song-flag-note">{t('songFlags.noteLabel')}</Label>
          <Textarea
            id="song-flag-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={MAX_NOTE}
            placeholder={t('songFlags.notePlaceholder')}
          />
        </Field>
      </FieldGroup>
      {data?.admin === true && openFlags.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold">{t('songFlags.openReports')}</h4>
          {openFlags.map((flag) => (
            <div key={flag.id} className="rounded-md border border-border p-2 text-xs">
              <p className="font-medium">
                {t(REASON_LABEL[flag.reason])}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('songFlags.reportedBy', { name: flag.flaggedBy })}
                </span>
              </p>
              {flag.note === '' ? null : <p className="mt-1 break-words">{flag.note}</p>}
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void close(flag.id, 'resolve')}
                >
                  {t('songFlags.resolve')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void close(flag.id, 'dismiss')}
                >
                  {t('songFlags.dismiss')}
                </Button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.actions.cancel')}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={sending}>
          {t('songFlags.submit')}
        </Button>
      </DialogFooter>
    </form>
  );
};

export const FlagSongDialog = () => {
  const { mode, close } = useDialog();
  const song = songOf(mode, 'flag-song');
  if (song === null) {
    return null;
  }

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="sm:max-w-sm">
        <FlagForm key={song.file_hash} song={song} onClose={close} />
      </DialogContent>
    </Dialog>
  );
};

export const DeleteSongDialog = () => {
  const { mode, close } = useDialog();
  const queryClient = useQueryClient();
  const song = songOf(mode, 'delete-song');

  const remove = async () => {
    if (song === null) {
      return;
    }
    close();
    try {
      await deleteSong(song.file_hash);
      void queryClient.invalidateQueries({ queryKey: SONGS });
      void queryClient.invalidateQueries({ queryKey: SONGS_META });
      void queryClient.invalidateQueries({ queryKey: MENU });
      void queryClient.invalidateQueries({ queryKey: SONG_FLAGS });
      toast.success(t('songFlags.deleted', { title: song.title }));
    } catch (error) {
      toast.error(t('songFlags.deleteFailed', { error: errorText(error) }));
    }
  };

  return (
    <AlertDialog open={song !== null} onOpenChange={close}>
      <AlertDialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('songFlags.deleteTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('songFlags.deleteDescription', { title: song?.title ?? '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={close}>{t('common.actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => void remove()}>
            {t('songFlags.deleteConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
