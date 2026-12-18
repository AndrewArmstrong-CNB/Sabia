import { memo, useEffect, useState } from 'react';

import { LiveStars } from '@/features/playback/components/live-stars';
import { MultiplayerScores } from '@/features/playback/components/playback-hud';
import {
  usePlaybackMicState,
  usePlaybackTranscriptState,
  usePlaybackTransportActions,
  usePlaybackTransportState,
} from '@/features/playback/providers';
import { BUBBLE_COUNTDOWN_SEC, secondsUntilLyrics } from '@/features/playback/utils/lyrics-gap';
import { isScoringEnabled } from '@/features/screen/screen-mode';
import { t, useTranslation } from '@/i18n';

/** Seconds before the lyrics resume at which the wait message turns into a countdown. */
export const DEFAULT_GAP_COUNTDOWN_SEC = 10;

const clock = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds));

  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** Where the song is and, while the singers rest, how long until the lyrics come back. */
const ScreenTimeline = ({ countdownSec }: { countdownSec: number }) => {
  useTranslation();
  const { segments } = usePlaybackTranscriptState();
  const { duration } = usePlaybackTransportState();
  const { subscribe, getCurrentTime } = usePlaybackTransportActions();
  const [now, setNow] = useState(0);
  const [until, setUntil] = useState<number | null>(null);

  useEffect(() => {
    // Only whole seconds reach React, so the 60 fps clock does not re-render the screen.
    const update = (time: number) => {
      setNow(Math.floor(time));
      const gap = secondsUntilLyrics(segments, time);
      setUntil(gap === null ? null : Math.ceil(gap));
    };
    update(getCurrentTime());

    return subscribe(update);
  }, [subscribe, getCurrentTime, segments]);

  const counting = until !== null && countdownSec > 0 && until <= countdownSec;
  // The last seconds are counted beside the lyrics, so the message steps aside for them.
  const waiting = until !== null && until > BUBBLE_COUNTDOWN_SEC;

  return (
    <>
      {waiting && (
        <output className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center text-white">
          <span className="text-3xl font-medium text-white/80">
            {counting ? t('screen.getReady') : t('screen.wait')}
          </span>
        </output>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center gap-4 bg-gradient-to-t from-black/60 to-transparent px-10 pb-6 pt-12 pr-44 text-white/80">
        <span className="w-12 text-right text-lg tabular-nums">{clock(now)}</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/20">
          <div
            className="h-full rounded-full bg-white/80"
            style={{ width: `${duration > 0 ? Math.min(100, (now / duration) * 100) : 0}%` }}
          />
        </div>
        <span className="w-12 text-lg tabular-nums">{clock(duration)}</span>
      </div>
    </>
  );
};

const ScreenScore = () => {
  const { multiplayer, players, pitchScore } = usePlaybackMicState();

  return multiplayer ? (
    <MultiplayerScores players={players} />
  ) : (
    <div className="flex flex-col items-end gap-1">
      <LiveStars score={pitchScore} />
      <span className="text-2xl font-semibold tabular-nums text-white">{pitchScore ?? '--'}</span>
    </div>
  );
};

/** The only things on the screen besides the lyrics: what is playing, how well it is sung, and where it is. */
export const ScreenHud = memo(
  ({
    title,
    artist,
    gapCountdownSec,
  }: {
    title: string;
    artist: string;
    gapCountdownSec: number;
  }) => {
    return (
      <>
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-6 bg-gradient-to-b from-black/60 to-transparent px-10 pb-12 pt-8">
          <div className="min-w-0">
            <h1 className="truncate text-3xl font-semibold text-white">{title}</h1>
            <p className="truncate text-xl text-white/60">{artist}</p>
          </div>
          {isScoringEnabled() && <ScreenScore />}
        </div>
        <ScreenTimeline countdownSec={gapCountdownSec} />
      </>
    );
  },
);
