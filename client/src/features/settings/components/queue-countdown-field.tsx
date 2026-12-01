import { t, tp } from '@/i18n';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';
import { Slider } from '@/shared/components/ui/slider';

import { QUEUE_COUNTDOWN_MAX } from './constants';
import { Hint } from './settings-controls';

type QueueCountdownFieldProps = {
  value: number;
  onChange: (seconds: number) => void;
  focusClassName: string;
};

export const QueueCountdownField = ({
  value,
  onChange,
  focusClassName,
}: QueueCountdownFieldProps) => (
  <Field>
    <Label>{t('settings.queueCountdown')}</Label>
    <Hint>
      {value === 0 ? t('settings.queueCountdownOff') : tp('settings.queueCountdownSeconds', value)}
    </Hint>
    <Slider
      min={0}
      max={QUEUE_COUNTDOWN_MAX}
      step={1}
      value={[value]}
      onValueChange={([seconds]) => onChange(seconds)}
      className={focusClassName}
    />
  </Field>
);
