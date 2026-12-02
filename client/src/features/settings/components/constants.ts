import { DEFAULT_PLAYBACK_SCALE } from '@/features/playback/lib/display-scale';
import { DEFAULT_LYRICS_STYLE, LYRICS_STYLE_PRESETS } from '@/features/playback/lib/lyrics-style';
import {
  DEFAULT_MIC_LATENCY_COMPENSATION_SEC,
  MAX_MIC_LATENCY_COMPENSATION_SEC,
} from '@/features/playback/lib/pitch/constants';
import {
  DEFAULT_QUEUE_COUNTDOWN_SEC,
  MAX_QUEUE_COUNTDOWN_SEC,
} from '@/features/playback/lib/queue-countdown';
import type { TranslationKey } from '@/i18n';
import type { AppConfig } from '@/types/AppConfig';

export { PLAYBACK_SCALE_MAX, PLAYBACK_SCALE_MIN } from '@/features/playback/lib/display-scale';

export type SettingsTab = 'general' | 'playback';
export type SettingsOption = {
  value: string;
  label: TranslationKey;
  description?: TranslationKey;
};

export const SETTINGS_TABS: { value: SettingsTab; label: TranslationKey }[] = [
  { value: 'general', label: 'settings.constants.general' },
  { value: 'playback', label: 'settings.constants.playback' },
];

export const PLAYBACK_MODES: SettingsOption[] = [
  {
    value: 'classic',
    label: 'settings.constants.classicMode',
    description: 'settings.constants.playbackReplacesTheMenuInDescription',
  },
  {
    value: 'session',
    label: 'settings.constants.sessionMode',
    description: 'settings.constants.playbackUsesASeparateWindowDescription',
  },
];

export const LYRICS_VERTICAL_POSITIONS: SettingsOption[] = [
  { value: 'bottom', label: 'settings.constants.bottom' },
  { value: 'center', label: 'settings.constants.center' },
  { value: 'top', label: 'settings.constants.top' },
];

export const LYRICS_HORIZONTAL_POSITIONS: SettingsOption[] = [
  { value: 'left', label: 'settings.constants.left' },
  { value: 'center', label: 'settings.constants.center' },
  { value: 'right', label: 'settings.constants.right' },
];

export const LYRICS_ROMANIZATION_MODES: SettingsOption[] = [
  { value: 'enabled', label: 'settings.constants.enabled' },
  { value: 'disabled', label: 'settings.constants.disabled' },
];

export const DEFAULTS = {
  mic_monitor_gain: 0.65,
  mic_latency_compensation_sec: DEFAULT_MIC_LATENCY_COMPENSATION_SEC,
  combine_multi_channel: true,
  multiplayer_combine_multi_channel: true,
  master_volume: 1,
  queue_countdown_sec: DEFAULT_QUEUE_COUNTDOWN_SEC,
  last_background: { kind: 'built_in_shader', id: 'plasma' },
  playback_mode: 'classic',
  lyrics_vertical_position: 'bottom',
  lyrics_horizontal_position: 'center',
  lyrics_scale: DEFAULT_PLAYBACK_SCALE,
  lyrics_style: DEFAULT_LYRICS_STYLE,
  pitch_graph_scale: DEFAULT_PLAYBACK_SCALE,
  lyrics_romanization_mode: 'enabled',
} satisfies Pick<
  AppConfig,
  | 'mic_monitor_gain'
  | 'mic_latency_compensation_sec'
  | 'combine_multi_channel'
  | 'multiplayer_combine_multi_channel'
  | 'master_volume'
  | 'queue_countdown_sec'
  | 'last_background'
  | 'playback_mode'
  | 'lyrics_vertical_position'
  | 'lyrics_horizontal_position'
  | 'lyrics_scale'
  | 'lyrics_style'
  | 'pitch_graph_scale'
  | 'lyrics_romanization_mode'
>;

export const MIC_MONITOR_GAIN_STEP = 0.01;
export const MIC_MONITOR_GAIN_MAX = 2;
export const MIC_LATENCY_STEP = 0.005;
export const MIC_LATENCY_MAX = MAX_MIC_LATENCY_COMPENSATION_SEC;
export const PLAYBACK_SCALE_STEP = 0.05;
export const QUEUE_COUNTDOWN_MAX = MAX_QUEUE_COUNTDOWN_SEC;

export const NAV = {
  tabSegment: 0,
  general: {
    window: 1,
    language: 2,
    microphone: 3,
    micMonitorGain: 4,
    micLatency: 5,
    micTest: 6,
  },
  playback: {
    background: 1,
    mode: 2,
    masterVolume: 3,
    queueCountdown: 4,
    lyricsVerticalPosition: 5,
    lyricsHorizontalPosition: 6,
    lyricsScale: 7,
    pitchGraphScale: 8,
    lyricsRomanizationMode: 9,
    lyricsStylePreset: 10,
    lyricsFont: 11,
    lyricsSungColor: 12,
    lyricsUnsungColor: 13,
    lyricsEffect: 14,
    lyricsTransition: 15,
    lyricsBackdrop: 16,
  },
} as const;

export function getSettingsStops(tab: SettingsTab, hasMultiChannelInput: boolean) {
  if (tab === 'general') {
    return [3, 2, 2, hasMultiChannelInput ? 2 : 1, 1, 2, 2, 2];
  }

  return [3, 2, 1, 1, 1, 1, 1, 1, 1, 2, LYRICS_STYLE_PRESETS.length, 1, 1, 1, 1, 1, 2, 2];
}
