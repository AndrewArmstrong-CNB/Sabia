import {
  LYRICS_EFFECT_OPTIONS,
  LYRICS_FONT_OPTIONS,
  LYRICS_STYLE_PRESETS,
  LYRICS_TRANSITION_OPTIONS,
  sameLyricsStyle,
} from '@/features/playback/lib/lyrics-style';
import { NAV } from '@/features/settings/components/constants';
import {
  Hint,
  SettingsButtonGroup,
  SettingsSelect,
} from '@/features/settings/components/settings-controls';
import { t, type TranslationKey } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';
import { cn } from '@/shared/utils/cn';
import type { LyricsStyle } from '@/types/LyricsStyle';

type LyricsStyleSettingsProps = {
  value: LyricsStyle;
  getFocusClassName: (segment: number, slot?: number) => string;
  onChange: (style: LyricsStyle) => void;
};

const COLOR_INPUT_CLASS = 'h-9 w-20 cursor-pointer rounded-md border bg-transparent p-1';

const BACKDROP_OPTIONS = [
  { value: true, label: 'settings.constants.enabled' },
  { value: false, label: 'settings.constants.disabled' },
] satisfies { value: boolean; label: TranslationKey }[];

export function LyricsStyleSettings({
  value,
  getFocusClassName,
  onChange,
}: LyricsStyleSettingsProps) {
  return (
    <>
      <Field>
        <Label>{t('settings.lyricsStyle.title')}</Label>
        <Hint>{t('settings.lyricsStyle.description')}</Hint>
        <div className="flex flex-wrap gap-2">
          {LYRICS_STYLE_PRESETS.map((preset, index) => (
            <Button
              key={preset.label}
              variant={sameLyricsStyle(preset.style, value) ? 'default' : 'outline'}
              onClick={() => onChange(preset.style)}
              className={getFocusClassName(NAV.playback.lyricsStylePreset, index)}
            >
              {t(preset.label)}
            </Button>
          ))}
        </div>
      </Field>

      <Field>
        <Label htmlFor="lyrics-font">{t('settings.lyricsStyle.fontLabel')}</Label>
        <Hint>{t('settings.lyricsStyle.fontHint')}</Hint>
        <SettingsSelect
          id="lyrics-font"
          label={t('settings.lyricsStyle.fontLabel')}
          placeholder={t('settings.lyricsStyle.fontLabel')}
          value={value.font}
          options={LYRICS_FONT_OPTIONS}
          triggerClassName={getFocusClassName(NAV.playback.lyricsFont)}
          onValueChange={(font) => onChange({ ...value, font })}
        />
      </Field>

      <Field>
        <Label htmlFor="lyrics-sung-color">{t('settings.lyricsStyle.sungColor')}</Label>
        <div>
          <input
            id="lyrics-sung-color"
            type="color"
            value={value.sung_color}
            onChange={(event) => onChange({ ...value, sung_color: event.target.value })}
            className={cn(COLOR_INPUT_CLASS, getFocusClassName(NAV.playback.lyricsSungColor))}
          />
        </div>
      </Field>

      <Field>
        <Label htmlFor="lyrics-unsung-color">{t('settings.lyricsStyle.unsungColor')}</Label>
        <div>
          <input
            id="lyrics-unsung-color"
            type="color"
            value={value.unsung_color}
            onChange={(event) => onChange({ ...value, unsung_color: event.target.value })}
            className={cn(COLOR_INPUT_CLASS, getFocusClassName(NAV.playback.lyricsUnsungColor))}
          />
        </div>
      </Field>

      <Field>
        <Label htmlFor="lyrics-effect">{t('settings.lyricsStyle.effectLabel')}</Label>
        <SettingsSelect
          id="lyrics-effect"
          label={t('settings.lyricsStyle.effectLabel')}
          placeholder={t('settings.lyricsStyle.effectLabel')}
          value={value.effect}
          options={LYRICS_EFFECT_OPTIONS}
          triggerClassName={getFocusClassName(NAV.playback.lyricsEffect)}
          onValueChange={(effect) => onChange({ ...value, effect })}
        />
      </Field>

      <Field>
        <Label htmlFor="lyrics-transition">{t('settings.lyricsStyle.transitionLabel')}</Label>
        <Hint>{t('settings.lyricsStyle.transitionHint')}</Hint>
        <SettingsSelect
          id="lyrics-transition"
          label={t('settings.lyricsStyle.transitionLabel')}
          placeholder={t('settings.lyricsStyle.transitionLabel')}
          value={value.transition}
          options={LYRICS_TRANSITION_OPTIONS}
          triggerClassName={getFocusClassName(NAV.playback.lyricsTransition)}
          onValueChange={(transition) => onChange({ ...value, transition })}
        />
      </Field>

      <Field>
        <Label>{t('settings.lyricsStyle.backdrop')}</Label>
        <SettingsButtonGroup
          value={value.backdrop}
          options={BACKDROP_OPTIONS}
          segment={NAV.playback.lyricsBackdrop}
          getFocusClassName={getFocusClassName}
          onChange={(backdrop) => onChange({ ...value, backdrop })}
        />
      </Field>
    </>
  );
}
