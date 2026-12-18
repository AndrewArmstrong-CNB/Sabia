import { memo, useEffect, useState } from 'react';

import { AlbumArt } from '@/features/library/components/song/album-art';
import { t, useTranslation } from '@/i18n';
import { Spinner } from '@/shared/components/ui/spinner';
import type { Song } from '@/types/Song';

const FADE_MS = 700;

type LoadingScreenProps = {
  song: Song;
  queuedBy?: string;
  /** Seconds left before the song starts, shown in place of the spinner. */
  countdown: number | null;
  /** The song is starting: fade out, then leave. */
  leaving: boolean;
};

export const LoadingScreen = memo(function LoadingScreen({
  song,
  queuedBy,
  countdown,
  leaving,
}: LoadingScreenProps) {
  useTranslation();
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (!leaving) {
      return undefined;
    }
    const timer = window.setTimeout(() => setGone(true), FADE_MS);

    return () => window.clearTimeout(timer);
  }, [leaving]);

  if (gone) {
    return null;
  }

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-50 overflow-hidden bg-[#05030d] transition-opacity duration-700 ease-out motion-reduce:transition-none ${leaving ? 'opacity-0' : 'opacity-100'}`}
      style={{
        background:
          'radial-gradient(circle at 50% 45%, rgb(126 78 184 / 35%) 0%, transparent 48%), radial-gradient(circle at 25% 30%, rgb(68 102 164 / 18%) 0%, transparent 44%), #05030d',
      }}
    >
      <div
        className="pointer-events-none absolute top-1/2 left-1/2 h-[110vmax] w-[110vmax] -translate-x-1/2 -translate-y-1/2"
        aria-hidden="true"
      >
        <div
          className="absolute inset-[8%] animate-spin rounded-full opacity-60 blur-3xl will-change-transform motion-reduce:animate-none"
          style={{
            animationDuration: '24s',
            background:
              'conic-gradient(from 20deg, transparent 0deg, rgb(86 111 190 / 55%) 55deg, transparent 115deg, rgb(143 72 195 / 60%) 190deg, transparent 255deg, rgb(48 115 172 / 45%) 315deg, transparent 360deg)',
          }}
        />
        <div
          className="absolute inset-[24%] animate-spin rounded-[42%] opacity-70 blur-2xl will-change-transform motion-reduce:animate-none"
          style={{
            animationDirection: 'reverse',
            animationDuration: '16s',
            background:
              'conic-gradient(from 0deg, transparent 0deg, rgb(176 87 211 / 50%) 70deg, transparent 145deg, rgb(75 126 202 / 45%) 230deg, transparent 310deg)',
          }}
        />
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 px-6 text-center">
        <AlbumArt
          song={song}
          className="size-[min(14rem,26svh)] rounded-lg shadow-2xl"
          fallbackIconClassName="size-16 text-white/50"
          lazy={false}
        />
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-balance text-white sm:text-2xl">
            {song.title}
          </h1>
          <p className="text-base text-white/70 sm:text-lg">{song.artist}</p>
          {queuedBy !== undefined && (
            <p className="text-sm font-medium text-white/80">
              {t('playback.queuedBy', { profile: queuedBy })}
            </p>
          )}
        </div>
        {countdown === null ? (
          <Spinner className="size-6 text-white/70" />
        ) : (
          <output className="flex flex-col items-center gap-1 text-white">
            <span className="text-lg font-medium text-white/80">
              {t('playback.countdown.getReady')}
            </span>
            <span className="text-8xl font-bold tabular-nums">{countdown}</span>
          </output>
        )}
      </div>
    </div>
  );
});
