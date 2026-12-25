import { PlayIcon } from 'lucide-react';

import { useLibraryFilter } from '@/features/menu/hooks/use-library-filter';
import {
  useQueuePlaylist,
  useStartNextPlaybackQueueSong,
} from '@/features/playback-queue/use-playback-queue';
import { useActiveTv } from '@/features/tv-sessions/use-tv-sessions';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';

/** Plays the open playlist from its first song, on the chosen TV or in this browser. */
export const PlayPlaylistButton = () => {
  const { playlist } = useLibraryFilter();
  const activeTv = useActiveTv();
  const { playPlaylist, isPreparing } = useStartNextPlaybackQueueSong([]);
  const { mutate: queuePlaylist, isLoading } = useQueuePlaylist();

  if (playlist === null) {
    return null;
  }

  return (
    <Button
      disabled={isPreparing || isLoading}
      onClick={() =>
        activeTv === null
          ? playPlaylist(playlist)
          : queuePlaylist({ playlist, addToFront: true, start: true })
      }
    >
      <PlayIcon />
      {t('playlists.playAll')}
    </Button>
  );
};
