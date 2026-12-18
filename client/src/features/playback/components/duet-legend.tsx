import { DUET_SUNG_RGB, resolveLyricsStyle } from '@/features/playback/lib/lyrics-style';
import { usePlaybackMicState } from '@/features/playback/providers';
import { playerDisplayName } from '@/features/playback/utils/player-display-name';
import type { LyricsStyle } from '@/types/LyricsStyle';

/** In a duet, who sings in which color, so each singer knows which lines are theirs. */
export const DuetLegend = ({ lyricsStyle }: { lyricsStyle?: LyricsStyle | null }) => {
  const { players } = usePlaybackMicState();
  const colors = { lead: resolveLyricsStyle(lyricsStyle).sungRgb, duet: DUET_SUNG_RGB };
  const parts = players.filter((player) => player.part !== undefined);
  if (parts.length === 0) {
    return null;
  }

  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex -translate-x-1/2 gap-4 rounded-full bg-black/50 px-4 py-1.5 text-sm font-medium text-white">
      {parts.map((player) => (
        <span key={player.id} className="flex items-center gap-2">
          <span
            className="size-3 rounded-full"
            style={{ backgroundColor: colors[player.part ?? 'lead'] }}
          />
          {playerDisplayName(player, players)}
        </span>
      ))}
    </div>
  );
};
