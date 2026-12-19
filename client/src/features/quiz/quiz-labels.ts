import type { QuestionKind } from '@/bridge/quiz';
import { t } from '@/i18n';

export const KIND_LABELS: Record<QuestionKind, () => string> = {
  guess_song: () => t('quiz.kind.guessSong'),
  complete_lyric: () => t('quiz.kind.completeLyric'),
  artist: () => t('quiz.kind.artist'),
  album: () => t('quiz.kind.album'),
  decade: () => t('quiz.kind.decade'),
};

export type QuizMode = 'lyrics' | 'listen' | 'trivia' | 'mix';

export const MODE_KEYS: readonly QuizMode[] = ['lyrics', 'listen', 'trivia', 'mix'];

/** What the host picks: each mode is a set of question kinds. */
export const MODES: Record<QuizMode, { kinds: QuestionKind[]; label: () => string }> = {
  lyrics: { kinds: ['complete_lyric'], label: () => t('quiz.mode.lyrics') },
  listen: { kinds: ['guess_song'], label: () => t('quiz.mode.listen') },
  trivia: { kinds: ['artist', 'album', 'decade'], label: () => t('quiz.mode.trivia') },
  mix: {
    kinds: ['guess_song', 'complete_lyric', 'artist', 'album', 'decade'],
    label: () => t('quiz.mode.mix'),
  },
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
