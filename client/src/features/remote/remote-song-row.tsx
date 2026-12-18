import { PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AlbumArt } from '@/features/library/components/song/album-art';
import { useAddPlaybackQueueEntry } from '@/features/playback-queue/use-playback-queue';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { canAdjust } from '@/features/remote/can-adjust';
import { RemoteSongAdjust } from '@/features/remote/remote-song-adjust';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import type { Song } from '@/types/Song';

/** A song with a one-tap add to the bottom of the queue, credited to this phone's profile. */
export function RemoteSongRow({ song }: { song: Song }) {
  const { mutate: add, isLoading } = useAddPlaybackQueueEntry();
  const profile = useCurrentProfile();

  return (
    <li className="flex items-center gap-3 py-1.5">
      <AlbumArt song={song} className="size-14 rounded-md" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base">{song.title}</p>
        <p className="truncate text-sm text-muted-foreground">{song.artist}</p>
      </div>
      {canAdjust(song) && <RemoteSongAdjust song={song} profileReady={profile !== undefined} />}
      <Button
        variant="ghost"
        size="icon-lg"
        className="text-primary"
        disabled={isLoading || profile === undefined}
        aria-label={t('remote.queue.addLabel', { value1: song.title })}
        onClick={() =>
          add(
            { song, tempo: song.tempo, keyOffset: song.key_offset, position: 'bottom' },
            { onSuccess: () => toast.success(t('remote.queue.added', { value1: song.title })) },
          )
        }
      >
        <PlusIcon />
      </Button>
    </li>
  );
}

export function RemoteSongList({ songs }: { songs: Song[] }) {
  return (
    <ul className="flex flex-col">
      {songs.map((song) => (
        <RemoteSongRow key={song.file_hash} song={song} />
      ))}
    </ul>
  );
}
