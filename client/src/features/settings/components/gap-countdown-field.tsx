import { t, tp } from '@/i18n';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';
import { Slider } from '@/shared/components/ui/slider';

import { Hint } from './settings-controls';

const GAP_COUNTDOWN_MAX = 30;

type GapCountdownFieldProps = {
  value: number;
  onChange: (seconds: number) => void;
};

/** How early a screen turns its wait message into a countdown before the lyrics resume. */
export const GapCountdownField = ({ value, onChange }: GapCountdownFieldProps) => (
  <Field>
    <Label>{t('settings.gapCountdown')}</Label>
    <Hint>
      {value === 0 ? t('settings.gapCountdownOff') : tp('settings.gapCountdownSeconds', value)}
    </Hint>
    <Slider
      min={0}
      max={GAP_COUNTDOWN_MAX}
      step={1}
      value={[value]}
      onValueChange={([seconds]) => onChange(seconds)}
    />
  </Field>
);
