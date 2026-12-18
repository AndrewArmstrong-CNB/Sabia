import type { Song } from '@/types/Song';

/** Key and tempo can be changed once the song is analyzed, and not for UltraStar songs or while the key is still being found. */
export const canAdjust = (song: Song): boolean =>
  song.is_analyzed &&
  song.transcript_source !== 'Usdx' &&
  !(song.transcript_source === 'Lrc' && song.no_stems && song.key === null);
