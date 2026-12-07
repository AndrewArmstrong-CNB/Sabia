import type { FlagReason } from '@/bridge/song-flags';
import type { TranslationKey } from '@/i18n';

export const REASON_LABEL: Record<FlagReason, TranslationKey> = {
  wrong_lyrics: 'songFlags.reason.wrongLyrics',
  bad_timing: 'songFlags.reason.badTiming',
  bad_audio: 'songFlags.reason.badAudio',
  wrong_info: 'songFlags.reason.wrongInfo',
  other: 'songFlags.reason.other',
};
