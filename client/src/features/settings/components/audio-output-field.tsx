import { useEffect, useState } from 'react';

import { Hint } from '@/features/settings/components/settings-controls';
import { t } from '@/i18n';
import {
  allowListingOutputs,
  getSavedOutput,
  listOutputs,
  outputSelectionSupported,
  saveOutput,
  watchDevices,
  type AudioOutput,
} from '@/shared/audio-output';
import { Button } from '@/shared/components/ui/button';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';

export const AudioOutputField = () => {
  const [outputs, setOutputs] = useState<AudioOutput[]>([]);
  const [selected, setSelected] = useState(getSavedOutput);
  const supported = outputSelectionSupported();

  useEffect(() => {
    if (!supported) {
      return undefined;
    }
    let live = true;
    const load = () => {
      void listOutputs().then((found) => {
        if (live) {
          setOutputs(found);
        }
        return found;
      });
    };
    load();
    const stop = watchDevices(load);

    return () => {
      live = false;
      stop();
    };
  }, [supported]);

  return (
    <Field>
      <Label htmlFor="settings-audio-output">{t('settings.audioOutput')}</Label>
      <Hint>
        {supported ? t('settings.audioOutputHint') : t('settings.audioOutputUnsupported')}
      </Hint>
      <select
        id="settings-audio-output"
        disabled={!supported}
        value={selected}
        onChange={(event) => {
          setSelected(event.target.value);
          saveOutput(event.target.value);
        }}
        className="h-8 w-full rounded-md border border-input bg-input/20 px-2 text-xs dark:bg-input/30"
      >
        <option value="">{t('settings.audioOutputDefault')}</option>
        {outputs.map((output) => (
          <option key={output.id} value={output.id}>
            {output.label}
          </option>
        ))}
      </select>
      {supported && outputs.length === 0 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void allowListingOutputs()
              .then(() => listOutputs())
              .then((found) => {
                setOutputs(found);
                return found;
              })
              .catch(() => undefined);
          }}
        >
          {t('settings.audioOutputShow')}
        </Button>
      ) : null}
    </Field>
  );
};
