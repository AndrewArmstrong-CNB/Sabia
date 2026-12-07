import { memo } from 'react';

import { LiveStars } from '@/features/playback/components/live-stars';
import { MultiplayerScores } from '@/features/playback/components/playback-hud';
import { usePlaybackMicState } from '@/features/playback/providers';

/** The only things on the screen besides the lyrics: what is playing and how well it is sung. */
export const ScreenHud = memo(({ title, artist }: { title: string; artist: string }) => {
  const { multiplayer, players, pitchScore } = usePlaybackMicState();

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-6 bg-gradient-to-b from-black/60 to-transparent px-10 pb-12 pt-8">
      <div className="min-w-0">
        <h1 className="truncate text-3xl font-semibold text-white">{title}</h1>
        <p className="truncate text-xl text-white/60">{artist}</p>
      </div>
      {multiplayer ? (
        <MultiplayerScores players={players} />
      ) : (
        <div className="flex flex-col items-end gap-1">
          <LiveStars score={pitchScore} />
          <span className="text-2xl font-semibold tabular-nums text-white">
            {pitchScore ?? '--'}
          </span>
        </div>
      )}
    </div>
  );
});
