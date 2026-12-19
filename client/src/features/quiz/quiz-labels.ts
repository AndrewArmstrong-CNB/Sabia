import type { QuestionKind } from '@/bridge/quiz';
import { t } from '@/i18n';

export const KIND_LABELS: Record<QuestionKind, () => string> = {
  guess_song: () => t('quiz.kind.guessSong'),
  complete_lyric: () => t('quiz.kind.completeLyric'),
  artist: () => t('quiz.kind.artist'),
  decade: () => t('quiz.kind.decade'),
};

/** A decade is sent as its first year, such as `1990`. */
export const optionLabel = (kind: QuestionKind, option: string): string =>
  kind === 'decade' ? t('quiz.decade', { value: option }) : option;

/** One colour per answer slot, so players can answer by colour from across the room. */
export const OPTION_COLORS = [
  'bg-red-600 text-white',
  'bg-blue-600 text-white',
  'bg-amber-500 text-black',
  'bg-green-600 text-white',
] as const;
