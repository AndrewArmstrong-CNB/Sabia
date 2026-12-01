import { useState, type FormEvent } from 'react';

import { useCurrentProfile } from '@/features/profiles/hooks/use-current-profile';
import { useProfileMutations } from '@/features/profiles/mutations/use-profile-mutations';
import { useProfiles } from '@/features/profiles/queries/use-profiles';
import { t, useTranslation } from '@/i18n';
import { Button } from '@/shared/components/ui/button';
import { Input } from '@/shared/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/components/ui/select';

/**
 * Lets this phone pick (or add) the profile its queued songs are credited to.
 * The choice belongs to this phone, so friends sharing one QR do not overwrite
 * each other.
 */
export const RemoteProfile = () => {
  useTranslation();
  const { data } = useProfiles();
  const current = useCurrentProfile();
  const { mutate, isLoading } = useProfileMutations();
  const [name, setName] = useState('');
  const profiles = data?.profiles ?? [];

  const add = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed !== '') {
      mutate({ name: trimmed, type: 'create' });
      setName('');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {profiles.length > 0 && (
        <Select
          value={current ?? ''}
          disabled={isLoading}
          onValueChange={(value) => mutate({ name: value, type: 'switch' })}
        >
          <SelectTrigger aria-label={t('remote.profile.label')}>
            <SelectValue placeholder={t('remote.profile.placeholder')} />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((profile) => (
              <SelectItem key={profile} value={profile}>
                {profile}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <form onSubmit={add} className="flex gap-2">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('remote.profile.newPlaceholder')}
          aria-label={t('remote.profile.newPlaceholder')}
          maxLength={64}
        />
        <Button type="submit" variant="outline" disabled={isLoading || name.trim() === ''}>
          {t('remote.profile.add')}
        </Button>
      </form>
    </div>
  );
};
