import { useQuery } from '@tanstack/react-query';
import { MaximizeIcon } from 'lucide-react';
import { useEffect } from 'react';

import { loadRemoteInfo } from '@/bridge/remote-control';
import { AlbumArt } from '@/features/library/components/song/album-art';
import { usePlaybackQueueQuery } from '@/features/playback-queue/use-playback-queue';
import { QueuePlaybackListener } from '@/features/playback-queue/components/queue-playback-listener';
import { t, useTranslation } from '@/i18n';
import { Button } from '@/shared/components/ui/button';

import { enterScreenMode } from './screen-mode';

const LISTED = 5;
const REMOTE_INFO_REFRESH_MS = 5 * 60 * 1000;

const toggleFullscreen = () => {
  if (document.fullscreenElement === null) {
    void document.documentElement.requestFullscreen().catch(() => undefined);
  } else {
    void document.exitFullscreen();
  }
};

const qrDataUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

/**
 * What the TV shows between songs: how to join from a phone and what plays next.
 * Playback itself takes over the whole window and returns here when it ends.
 */
export const ScreenPage = () => {
  useTranslation();
  const { data: queue = [] } = usePlaybackQueueQuery();
  const { data: remote } = useQuery({
    queryKey: ['remote-control'],
    queryFn: loadRemoteInfo,
    retry: false,
    refetchInterval: REMOTE_INFO_REFRESH_MS,
  });

  useEffect(() => {
    enterScreenMode();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'f' || event.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const upNext = queue.slice(0, LISTED);

  return (
    <div className="fixed inset-0 flex flex-col bg-gradient-to-br from-zinc-950 via-neutral-900 to-zinc-950 text-white">
      <QueuePlaybackListener />
      <header className="flex items-center justify-between px-16 pt-12">
        <h1 className="text-5xl font-semibold tracking-tight">Sabiá</h1>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-white/40 hover:text-white"
          onClick={toggleFullscreen}
        >
          <MaximizeIcon />
          {t('screen.fullscreen')}
        </Button>
      </header>

      <main className="grid flex-1 grid-cols-2 items-center gap-16 px-16 pb-16">
        <section className="flex flex-col items-center gap-8">
          {remote?.url === null || remote === undefined ? null : (
            <>
              <div className="rounded-3xl bg-white p-6 shadow-2xl">
                <img
                  src={qrDataUrl(remote.qrSvg ?? '')}
                  alt={t('remote.control.title')}
                  className="size-72"
                />
              </div>
              <p className="text-3xl font-medium text-white/80">{t('screen.scan')}</p>
              <p className="font-mono text-lg text-white/40">{remote.url}</p>
            </>
          )}
        </section>

        <section className="flex min-w-0 flex-col gap-6">
          <h2 className="text-3xl font-semibold text-white/80">{t('screen.upNext')}</h2>
          {upNext.length === 0 ? (
            <p className="text-2xl text-white/40">{t('screen.empty')}</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {upNext.map((entry, index) => (
                <li
                  key={entry.id}
                  className={`flex items-center gap-5 rounded-2xl p-3 ${index === 0 ? 'bg-white/10' : ''}`}
                >
                  <AlbumArt
                    song={entry.song}
                    className="size-20 shrink-0 rounded-xl"
                    fallbackIconClassName="size-8"
                    lazy={false}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-2xl font-medium">{entry.song.title}</p>
                    <p className="truncate text-lg text-white/60">
                      {entry.song.artist}
                      {entry.addedBy === undefined || entry.addedBy === ''
                        ? ''
                        : ` · ${t('screen.addedBy', { name: entry.addedBy })}`}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
    </div>
  );
};
