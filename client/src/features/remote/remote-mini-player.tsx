import { ChevronUpIcon, ListMusicIcon } from 'lucide-react';
import { useState } from 'react';

import type { PlaybackQueueEntry } from '@/bridge/playback-queue';
import { AlbumArt } from '@/features/library/components/song/album-art';
import { usePlaybackStatus } from '@/features/remote/hooks/use-playback-status';
import { RemotePlaybackControl } from '@/features/remote/remote-playback-control';
import { t } from '@/i18n';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/shared/components/ui/sheet';

/** One line above the tabs; tapping it opens the playback controls. */
export function RemoteMiniPlayer({ entries }: { entries: PlaybackQueueEntry[] }) {
  const [open, setOpen] = useState(false);
  const status = usePlaybackStatus();
  const next = entries.at(0);
  const playing = status?.active === true;

  if (next === undefined && !playing) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('remote.player.open')}
        className="flex items-center gap-3 border-t bg-card px-4 py-2 text-left"
      >
        {next === undefined ? (
          <div className="flex size-11 items-center justify-center rounded-md bg-muted">
            <ListMusicIcon className="size-5" />
          </div>
        ) : (
          <AlbumArt song={next.song} className="size-11 rounded-md" lazy={false} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            {playing ? t('remote.player.active') : next?.song.title}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {t('remote.queue.count', { value1: entries.length })}
          </p>
        </div>
        <ChevronUpIcon className="size-5 text-muted-foreground" />
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] overflow-y-auto rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle>{t('remote.player.open')}</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-2">
            <RemotePlaybackControl entryCount={entries.length} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
