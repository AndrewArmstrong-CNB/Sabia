import { MaximizeIcon, Volume2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { AlbumArt } from '@/features/library/components/song/album-art';
import { QueuePlaybackListener } from '@/features/playback-queue/components/queue-playback-listener';
import { usePlaybackQueueQuery } from '@/features/playback-queue/use-playback-queue';
import { isScoringEnabled, setScoringEnabled } from '@/features/screen/screen-mode';
import { AudioOutputField } from '@/features/settings/components/audio-output-field';
import { t, useTranslation } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Checkbox } from '@/shared/components/ui/checkbox';

const LISTED = 5;

const toggleFullscreen = () => {
  if (document.fullscreenElement === null) {
    void document.documentElement.requestFullscreen().catch(() => undefined);
  } else {
    void document.exitFullscreen();
  }
};

/**
 * What the TV shows between songs: how to join from a phone and what plays next.
 * Playback itself takes over the whole window and returns here when it ends.
 */
export const ScreenPage = () => {
  useTranslation();
  const { data: queue = [] } = usePlaybackQueueQuery();
  const [soundOpen, setSoundOpen] = useState(false);
  const [scoring, setScoring] = useState(isScoringEnabled);

  useEffect(() => {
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
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-white/40 hover:text-white"
            onClick={() => setSoundOpen((open) => !open)}
          >
            <Volume2Icon />
            {t('screen.sound')}
          </Button>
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
        </div>
      </header>

      {soundOpen && (
        <div className="dark absolute top-28 right-16 z-10 w-80 rounded-xl bg-zinc-900 p-4 text-white shadow-2xl">
          <AudioOutputField />
          <label className="mt-4 flex items-center gap-2 text-sm">
            <Checkbox
              checked={scoring}
              onCheckedChange={(value) => {
                setScoringEnabled(value === true);
                setScoring(value === true);
              }}
            />
            {t('screen.scoring')}
          </label>
        </div>
      )}

      <main className="flex flex-1 items-center px-16 pb-16">
        <section className="flex min-w-0 max-w-3xl flex-col gap-6">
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
