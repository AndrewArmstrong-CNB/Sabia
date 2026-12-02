import type { TranslationKey } from '@/i18n';
import type { LyricsStyle } from '@/types/LyricsStyle';

const FONT_STACKS = {
  sans: 'var(--font-sans)',
  rounded: "ui-rounded, 'Hiragino Maru Gothic ProN', Quicksand, Nunito, var(--font-sans)",
  serif: "Georgia, 'Times New Roman', var(--font-sans)",
  condensed: "Impact, 'Arial Narrow Bold', Haettenschweiler, var(--font-sans)",
  mono: "ui-monospace, 'SF Mono', Menlo, Consolas, var(--font-sans)",
  handwriting: "'Bradley Hand', 'Segoe Print', 'Comic Sans MS', cursive, var(--font-sans)",
} as const;

const EFFECT_SHADOWS = {
  none: 'none',
  outline:
    '-0.045em 0 #000, 0.045em 0 #000, 0 -0.045em #000, 0 0.045em #000, -0.035em -0.035em #000, 0.035em -0.035em #000, -0.035em 0.035em #000, 0.035em 0.035em #000',
  glow: '0 0 0.3em currentColor, 0 0 0.7em currentColor, 0 0.05em 0.1em rgb(0 0 0 / 0.6)',
  shadow: '0 0.06em 0.12em rgb(0 0 0 / 0.85)',
} as const;

const TRANSITION_CLASSES = {
  none: '',
  fade: 'motion-safe:animate-lyric-fade',
  slide: 'motion-safe:animate-lyric-slide',
  zoom: 'motion-safe:animate-lyric-zoom',
} as const;

type LyricsFont = keyof typeof FONT_STACKS;
type LyricsEffect = keyof typeof EFFECT_SHADOWS;
type LyricsTransition = keyof typeof TRANSITION_CLASSES;

export const LYRICS_FONT_OPTIONS = [
  { value: 'sans', label: 'settings.lyricsStyle.font.sans' },
  { value: 'rounded', label: 'settings.lyricsStyle.font.rounded' },
  { value: 'serif', label: 'settings.lyricsStyle.font.serif' },
  { value: 'condensed', label: 'settings.lyricsStyle.font.condensed' },
  { value: 'mono', label: 'settings.lyricsStyle.font.mono' },
  { value: 'handwriting', label: 'settings.lyricsStyle.font.handwriting' },
] as const satisfies readonly { value: LyricsFont; label: TranslationKey }[];

export const LYRICS_EFFECT_OPTIONS = [
  { value: 'none', label: 'settings.lyricsStyle.effect.none' },
  { value: 'outline', label: 'settings.lyricsStyle.effect.outline' },
  { value: 'glow', label: 'settings.lyricsStyle.effect.glow' },
  { value: 'shadow', label: 'settings.lyricsStyle.effect.shadow' },
] as const satisfies readonly { value: LyricsEffect; label: TranslationKey }[];

export const LYRICS_TRANSITION_OPTIONS = [
  { value: 'none', label: 'settings.lyricsStyle.transition.none' },
  { value: 'fade', label: 'settings.lyricsStyle.transition.fade' },
  { value: 'slide', label: 'settings.lyricsStyle.transition.slide' },
  { value: 'zoom', label: 'settings.lyricsStyle.transition.zoom' },
] as const satisfies readonly { value: LyricsTransition; label: TranslationKey }[];

export const DEFAULT_LYRICS_STYLE: LyricsStyle = {
  font: 'sans',
  sung_color: '#ffd23f',
  unsung_color: '#ffffff',
  effect: 'outline',
  transition: 'fade',
  backdrop: true,
};

export const LYRICS_STYLE_PRESETS: readonly { label: TranslationKey; style: LyricsStyle }[] = [
  { label: 'settings.lyricsStyle.preset.sabia', style: DEFAULT_LYRICS_STYLE },
  {
    label: 'settings.lyricsStyle.preset.classic',
    style: {
      font: 'sans',
      sung_color: '#ffffff',
      unsung_color: '#ffffff',
      effect: 'none',
      transition: 'fade',
      backdrop: true,
    },
  },
  {
    label: 'settings.lyricsStyle.preset.neon',
    style: {
      font: 'rounded',
      sung_color: '#00f5ff',
      unsung_color: '#d6b8ff',
      effect: 'glow',
      transition: 'fade',
      backdrop: true,
    },
  },
  {
    label: 'settings.lyricsStyle.preset.fire',
    style: {
      font: 'condensed',
      sung_color: '#ff6a3d',
      unsung_color: '#ffe9c2',
      effect: 'glow',
      transition: 'fade',
      backdrop: true,
    },
  },
  {
    label: 'settings.lyricsStyle.preset.contrast',
    style: {
      font: 'sans',
      sung_color: '#ffff00',
      unsung_color: '#ffffff',
      effect: 'outline',
      transition: 'fade',
      backdrop: true,
    },
  },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const fontOf = (value: string | undefined): LyricsFont =>
  LYRICS_FONT_OPTIONS.find((option) => option.value === value)?.value ?? 'sans';

const effectOf = (value: string | undefined): LyricsEffect =>
  LYRICS_EFFECT_OPTIONS.find((option) => option.value === value)?.value ?? 'outline';

const transitionOf = (value: string | undefined): LyricsTransition =>
  LYRICS_TRANSITION_OPTIONS.find((option) => option.value === value)?.value ?? 'fade';

const colorOr = (value: string | undefined, fallback: string): string =>
  value !== undefined && HEX_COLOR.test(value) ? value.toLowerCase() : fallback;

export function normalizeLyricsStyle(style: LyricsStyle | null | undefined): LyricsStyle {
  return {
    font: fontOf(style?.font),
    sung_color: colorOr(style?.sung_color, DEFAULT_LYRICS_STYLE.sung_color),
    unsung_color: colorOr(style?.unsung_color, DEFAULT_LYRICS_STYLE.unsung_color),
    effect: effectOf(style?.effect),
    transition: transitionOf(style?.transition),
    backdrop: style?.backdrop ?? DEFAULT_LYRICS_STYLE.backdrop,
  };
}

export const sameLyricsStyle = (a: LyricsStyle, b: LyricsStyle): boolean =>
  a.font === b.font &&
  a.sung_color === b.sung_color &&
  a.unsung_color === b.unsung_color &&
  a.effect === b.effect &&
  a.transition === b.transition &&
  a.backdrop === b.backdrop;

export const DUET_SUNG_RGB = 'rgb(255,111,181)';
export const DUET_UNSUNG_RGB = 'rgb(255,214,235)';

const hexToRgb = (hex: string): string =>
  `rgb(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)})`;

export type ResolvedLyricsStyle = {
  fontFamily: string;
  textShadow: string;
  transitionClass: string;
  sungRgb: string;
  unsungRgb: string;
  backdrop: boolean;
};

export function resolveLyricsStyle(style: LyricsStyle | null | undefined): ResolvedLyricsStyle {
  const normalized = normalizeLyricsStyle(style);
  return {
    fontFamily: FONT_STACKS[fontOf(normalized.font)],
    textShadow: EFFECT_SHADOWS[effectOf(normalized.effect)],
    transitionClass: TRANSITION_CLASSES[transitionOf(normalized.transition)],
    sungRgb: hexToRgb(normalized.sung_color),
    unsungRgb: hexToRgb(normalized.unsung_color),
    backdrop: normalized.backdrop,
  };
}
