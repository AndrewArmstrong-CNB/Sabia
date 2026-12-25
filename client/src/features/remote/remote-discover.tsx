import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, PlayIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { loadLibraryMenuItems } from '@/bridge/library';
import { AlbumArt } from '@/features/library/components/song/album-art';
import { useQueuePlaylist } from '@/features/playback-queue/use-playback-queue';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { usePlaybackStatus } from '@/features/remote/hooks/use-playback-status';
import { useRemoteSongs, type RemoteSongFilter } from '@/features/remote/hooks/use-remote-songs';
import { RemoteSongList } from '@/features/remote/remote-song-row';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Skeleton } from '@/shared/components/ui/skeleton';
import { SONGS } from '@/shared/query-keys';
import type { LibraryMenuItem } from '@/types/LibraryMenuItem';

const SONGS_SHELF = 30;
const GROUP_SONGS = 100;

type Group = { label: string; filter: RemoteSongFilter };

/** An artist or genre, covered by the art of its first song. */
function GroupCard({
  item,
  filter,
  onOpen,
}: {
  item: LibraryMenuItem;
  filter: RemoteSongFilter;
  onOpen: () => void;
}) {
  const { data } = useRemoteSongs(filter, 1);
  const cover = data?.processed[0];

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-36 shrink-0 snap-start flex-col gap-2 text-left focus-visible:outline-none"
    >
      {cover === undefined ? (
        <Skeleton className="aspect-square w-full rounded-xl" />
      ) : (
        <AlbumArt
          song={cover}
          className="aspect-square w-full rounded-xl"
          fallbackIconClassName="size-8"
        />
      )}
      <span className="truncate text-sm font-medium">{item.label}</span>
    </button>
  );
}

function Shelf({
  title,
  items,
  kind,
  onOpen,
}: {
  title: string;
  items: LibraryMenuItem[];
  kind: 'artist' | 'genre' | 'playlist';
  onOpen: (group: Group) => void;
}) {
  const shown = items.filter((item) => Number(item.analysedCount) > 0);

  if (shown.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {shown.map((item) => {
          const filter = { [kind]: item.value };
          return (
            <GroupCard
              key={item.value}
              item={item}
              filter={filter}
              onOpen={() => onOpen({ label: item.label, filter })}
            />
          );
        })}
      </div>
    </section>
  );
}

/** Queues the whole playlist after what others picked, and starts the queue when nothing is playing. */
function PlayAllButton({ playlist, label }: { playlist: string; label: string }) {
  const { mutate: queuePlaylist, isLoading } = useQueuePlaylist();
  const profile = useCurrentProfile();
  const status = usePlaybackStatus();

  return (
    <Button
      size="lg"
      disabled={isLoading || profile === undefined || status === undefined}
      onClick={() =>
        queuePlaylist(
          { playlist, addToFront: false, start: status?.active !== true },
          { onSuccess: () => toast.success(t('remote.queue.added', { value1: label })) },
        )
      }
    >
      <PlayIcon />
      {t('playlists.playAll')}
    </Button>
  );
}

function GroupSongs({ group, onBack }: { group: Group; onBack: () => void }) {
  const { data } = useRemoteSongs(group.filter, GROUP_SONGS);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label={t('remote.discover.back')}
          onClick={onBack}
        >
          <ChevronLeftIcon />
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-xl font-semibold">{group.label}</h2>
        {group.filter.playlist === undefined ? null : (
          <PlayAllButton playlist={group.filter.playlist} label={group.label} />
        )}
      </div>
      <RemoteSongList songs={data?.processed ?? []} />
    </div>
  );
}

/** Artists and genres as shelves of covers, then the songs themselves. */
export function RemoteDiscover() {
  const [group, setGroup] = useState<Group>();
  const { data: menu } = useQuery({
    queryKey: [...SONGS, 'remote-menu'],
    queryFn: loadLibraryMenuItems,
  });
  const { data: songs } = useRemoteSongs({}, SONGS_SHELF);

  if (group !== undefined) {
    return <GroupSongs group={group} onBack={() => setGroup(undefined)} />;
  }

  return (
    <div className="flex flex-col gap-7">
      <Shelf
        title={t('remote.discover.playlists')}
        items={menu?.playlists ?? []}
        kind="playlist"
        onOpen={setGroup}
      />
      <Shelf
        title={t('remote.discover.artists')}
        items={menu?.artists ?? []}
        kind="artist"
        onOpen={setGroup}
      />
      <Shelf
        title={t('remote.discover.genres')}
        items={menu?.genres ?? []}
        kind="genre"
        onOpen={setGroup}
      />
      <section className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">{t('remote.discover.songs')}</h2>
        <RemoteSongList songs={songs?.processed ?? []} />
      </section>
    </div>
  );
}
