import { useState, useSyncExternalStore } from 'react';

import { useProfiles } from '@/features/profiles/queries/use-profiles';
import { t, useTranslation } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Field } from '@/shared/components/ui/field';
import { Label } from '@/shared/components/ui/label';

import { currentQuestion, publish, subscribeQuestion, type Pending } from './duet-singers-store';

const NOBODY = '';

function SingerSelect({
  label,
  value,
  profiles,
  onChange,
}: {
  label: string;
  value: string;
  profiles: readonly string[];
  onChange: (name: string) => void;
}) {
  return (
    <Field>
      <Label>{label}</Label>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-md border border-input bg-input/20 px-2 text-sm dark:bg-input/30"
      >
        <option value={NOBODY}>{t('duet.singers.guest')}</option>
        {profiles.map((profile) => (
          <option key={profile} value={profile}>
            {profile}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SingersForm({ current, profiles }: { current: Pending; profiles: readonly string[] }) {
  const [lead, setLead] = useState(NOBODY);
  const [duet, setDuet] = useState(NOBODY);
  // Two singers cannot share a profile: the scores are kept per profile.
  const clash = lead !== NOBODY && lead === duet;

  const answer = () =>
    current.resolve({
      ...(lead === NOBODY ? {} : { lead }),
      ...(duet === NOBODY ? {} : { duet }),
    });

  return (
    <>
      <div className="flex flex-col gap-3">
        <SingerSelect
          label={t('duet.singers.lead')}
          value={lead}
          profiles={profiles}
          onChange={setLead}
        />
        <SingerSelect
          label={t('duet.singers.duet')}
          value={duet}
          profiles={profiles}
          onChange={setDuet}
        />
        {clash && <p className="text-sm text-destructive">{t('duet.singers.clash')}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => current.reject()}>
          {t('common.actions.cancel')}
        </Button>
        <Button type="button" disabled={clash} onClick={answer}>
          {t('duet.singers.add')}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Mounted once per page: asks who sings which part when a duet is queued. */
export function DuetSingersDialog() {
  useTranslation();
  const current = useSyncExternalStore(subscribeQuestion, currentQuestion);
  const { data } = useProfiles();

  return (
    <Dialog
      open={current !== null}
      onOpenChange={(open) => {
        if (!open) {
          current?.reject();
          publish(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('duet.singers.title')}</DialogTitle>
          <DialogDescription>
            {current === null ? '' : `${current.song.title} — ${current.song.artist}`}
          </DialogDescription>
        </DialogHeader>
        {current !== null && (
          <SingersForm
            key={current.song.file_hash}
            current={{
              ...current,
              resolve: (singers) => {
                current.resolve(singers);
                publish(null);
              },
            }}
            profiles={data?.profiles ?? []}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
