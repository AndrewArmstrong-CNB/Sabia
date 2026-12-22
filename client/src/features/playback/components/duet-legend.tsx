import { DUET_SUNG_RGB, resolveLyricsStyle } from '@/features/playback/lib/lyrics-style';
import { usePlaybackMicState } from '@/features/playback/providers';
import { playerDisplayName } from '@/features/playback/utils/player-display-name';
import { useTranslation } from '@/i18n';
import type { LyricsStyle } from '@/types/LyricsStyle';
import type { Segment } from '@/types/Transcript';

type DuetLegendProps = { segments: readonly Segment[]; lyricsStyle?: LyricsStyle | null };

/** In a duet, who sings in which color: the chosen singers, or just the two voices. */
export const DuetLegend = ({ segments, lyricsStyle }: DuetLegendProps) => {
  const { t } = useTranslation();
  const { players } = usePlaybackMicState();
  const colors = { lead: resolveLyricsStyle(lyricsStyle).sungRgb, duet: DUET_SUNG_RGB };
  const singers = players
    .filter((player) => player.part !== undefined)
    .map((player) => ({ part: player.part ?? 'lead', name: playerDisplayName(player, players) }));
  const isDuet = segments.some(({ voice }) => voice === 'duet' || voice === 'both');
  if (singers.length === 0 && !isDuet) {
    return null;
  }
  const parts =
    singers.length > 0
      ? singers
      : [
          { part: 'lead' as const, name: t('duet.singers.lead') },
          { part: 'duet' as const, name: t('duet.singers.duet') },
        ];

  return (
    <div className="pointer-events-none absolute top-3 left-1/2 z-20 flex -translate-x-1/2 gap-4 rounded-full bg-black/50 px-4 py-1.5 text-sm font-medium text-white">
      {parts.map(({ part, name }) => (
        <span key={part} className="flex items-center gap-2">
          <span className="size-3 rounded-full" style={{ backgroundColor: colors[part] }} />
          {name}
        </span>
      ))}
    </div>
  );
};
