import { SlidersHorizontalIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { Shifts } from '@/features/library/components/song-details/shifts';
import { useAddPlaybackQueueEntry } from '@/features/playback-queue/use-playback-queue';
import { t, useTranslation } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import type { Song } from '@/types/Song';

/** Picks the key and tempo of a song before it joins the queue. */
export function RemoteSongAdjust({ song, profileReady }: { song: Song; profileReady: boolean }) {
  useTranslation();
  const [open, setOpen] = useState(false);
  const [tempo, setTempo] = useState(song.tempo);
  const [keyOffset, setKeyOffset] = useState(song.key_offset);
  const { mutate: add, isLoading } = useAddPlaybackQueueEntry();

  return (
    <>
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label={t('remote.queue.adjustLabel', { value1: song.title })}
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontalIcon />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{song.title}</DialogTitle>
            <DialogDescription>{song.artist}</DialogDescription>
          </DialogHeader>
          <Shifts
            song={song}
            tempo={tempo}
            keyOffset={keyOffset}
            onTempoChange={setTempo}
            onKeyOffsetChange={setKeyOffset}
          />
          <DialogFooter>
            <Button
              disabled={isLoading || !profileReady}
              onClick={() =>
                add(
                  { song, tempo, keyOffset, position: 'bottom' },
                  {
                    onSuccess: () => {
                      toast.success(t('remote.queue.added', { value1: song.title }));
                      setOpen(false);
                    },
                  },
                )
              }
            >
              {t('remote.queue.addToQueue')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
