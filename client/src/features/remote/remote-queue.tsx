import { CompassIcon, ListMusicIcon, MicVocalIcon, SearchIcon, UserRoundIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { setActiveTv } from '@/bridge/tv';
import { QueueList } from '@/features/playback-queue/components/queue-list';
import { DuetSingersDialog } from '@/features/playback-queue/duet-singers';
import {
  useMovePlaybackQueueEntry,
  usePlaybackQueueQuery,
  useRemovePlaybackQueueEntry,
} from '@/features/playback-queue/use-playback-queue';
import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { useProfiles } from '@/features/profiles/queries/use-profiles';
import { QuizPhone } from '@/features/quiz/quiz-phone';
import { RemoteDiscover } from '@/features/remote/remote-discover';
import { RemoteMiniPlayer } from '@/features/remote/remote-mini-player';
import { RemoteProfile } from '@/features/remote/remote-profile';
import { RemoteSearch } from '@/features/remote/remote-search';
import { SongRequestsPanel } from '@/features/song-requests/song-requests-panel';
import { t } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/shared/components/ui/sheet';
import { cn } from '@/shared/utils/cn';

type Tab = 'discover' | 'search' | 'queue' | 'request';

const TABS = [
  { id: 'discover', icon: CompassIcon, label: () => t('remote.discover.title') },
  { id: 'search', icon: SearchIcon, label: () => t('remote.search.title') },
  { id: 'queue', icon: ListMusicIcon, label: () => t('remote.queue.title') },
  { id: 'request', icon: MicVocalIcon, label: () => t('requests.tab') },
] as const;

/** Names the phone's profile and opens the picker; songs can only be added once one is chosen. */
function ProfileButton() {
  const profile = useCurrentProfile();
  const { data } = useProfiles();
  const [open, setOpen] = useState(false);
  // A phone that has just connected is asked who it is before it can queue anything.
  const mustChoose = data !== undefined && profile === undefined;

  return (
    <>
      <Button
        variant={profile === undefined ? 'default' : 'outline'}
        className="max-w-40 rounded-full"
        aria-label={t('remote.profile.label')}
        onClick={() => setOpen(true)}
      >
        <UserRoundIcon />
        <span className="truncate">{profile ?? t('remote.profile.placeholder')}</span>
      </Button>
      <Sheet open={open || mustChoose} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle>{t('remote.profile.label')}</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-2">
            <RemoteProfile />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * The phone surface. Deliberately narrow: discover, search, the queue, and
 * playback requests. Nothing here plays audio on the phone itself.
 */
export const RemoteQueuePage = () => {
  const { data: entries = [] } = usePlaybackQueueQuery();
  const { mutate: move, isLoading: reordering } = useMovePlaybackQueueEntry();
  const { mutate: remove, isLoading: removing } = useRemovePlaybackQueueEntry();
  const [tab, setTab] = useState<Tab>('discover');

  // The token only has to be in the URL once; the server turns it into a
  // cookie so it does not linger in the address bar or the browser history.
  useEffect(() => {
    const url = new URL(window.location.href);
    // Without sign-in the QR names the TV it belongs to; with it the server binds the phone itself.
    const tv = url.searchParams.get('tv');
    if (tv !== null && tv !== '') {
      setActiveTv(tv);
    }
    if (url.searchParams.has('t') || url.searchParams.has('tv')) {
      url.searchParams.delete('t');
      url.searchParams.delete('tv');
      window.history.replaceState(null, '', url);
    }
  }, []);

  const current = TABS.find((item) => item.id === tab);

  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col overflow-x-hidden">
      <DuetSingersDialog />
      <QuizPhone />
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h1 className="text-3xl font-bold">{current?.label()}</h1>
        <ProfileButton />
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {tab === 'discover' ? <RemoteDiscover /> : null}
        {tab === 'search' ? <RemoteSearch /> : null}
        {tab === 'request' ? <SongRequestsPanel /> : null}
        {tab === 'queue' ? (
          <QueueList
            entries={entries}
            disabled={reordering || removing}
            onMove={move}
            onRemove={remove}
            dragFromRow
          />
        ) : null}
      </main>

      <RemoteMiniPlayer entries={entries} />

      <nav className="grid shrink-0 grid-cols-4 border-t bg-card pb-[env(safe-area-inset-bottom)]">
        {TABS.map(({ id, icon: Icon, label }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
            className={cn(
              'flex flex-col items-center gap-1 py-2.5 text-xs transition-colors',
              tab === id ? 'text-primary' : 'text-muted-foreground',
            )}
          >
            <Icon className="size-6" />
            {label()}
          </button>
        ))}
      </nav>
    </div>
  );
};
