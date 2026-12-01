import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import {
  beginTotp,
  assignProfile,
  changePassword,
  clearPasskeys,
  confirmTotp,
  createUser,
  deleteUser,
  disableTotp,
  listProfileOwners,
  listUsers,
  loadAccount,
  loadAuthStatus,
  logout,
  passkeysSupported,
  registerPasskey,
  type Account,
  type TotpEnrollment,
} from '@/bridge/auth';
import { describeAuthError } from '@/features/auth/auth-error';
import { t, useTranslation, type TranslationKey } from '@/i18n';
import { Alert, AlertDescription } from '@/shared/components/ui/alert';
import { Button } from '@/shared/components/ui/button';
import { Checkbox } from '@/shared/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/shared/components/ui/dialog';
import { Field } from '@/shared/components/ui/field';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/components/ui/select';
import { Separator } from '@/shared/components/ui/separator';

const AUTH_STATUS_KEY = ['auth', 'status'] as const;
const ACCOUNT_KEY = ['auth', 'account'] as const;
const USERS_KEY = ['auth', 'users'] as const;
const PROFILES_KEY = ['auth', 'profiles'] as const;
const UNASSIGNED = 'none';

/** Runs one account action and refreshes what it may have changed. */
const useAccountAction = (successKey: TranslationKey | null) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (action: () => Promise<unknown>) => action(),
    onMutate: () => setError(null),
    onSuccess: async () => {
      if (successKey !== null) {
        toast.success(t(successKey));
      }
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
    },
    onError: (caught) => setError(describeAuthError(caught)),
  });

  return { error, pending: mutation.isPending, run: mutation.mutate };
};

const ErrorNote = ({ error }: { error: string | null }) =>
  error === null ? null : (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

const PasswordSection = () => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const { error, pending, run } = useAccountAction('auth.password.changed');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      await changePassword({ password: current, newPassword: next });
      setCurrent('');
      setNext('');
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('auth.password.title')}</h3>
      <Field>
        <Label htmlFor="account-current-password">{t('auth.field.currentPassword')}</Label>
        <Input
          id="account-current-password"
          type="password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          autoComplete="current-password"
          required
        />
      </Field>
      <Field>
        <Label htmlFor="account-new-password">{t('auth.field.newPassword')}</Label>
        <Input
          id="account-new-password"
          type="password"
          value={next}
          onChange={(event) => setNext(event.target.value)}
          autoComplete="new-password"
          minLength={10}
          required
        />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" disabled={pending} className="self-start">
        {t('auth.password.title')}
      </Button>
    </form>
  );
};

const TotpSection = ({ enabled }: { enabled: boolean }) => {
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const { error, pending, run } = useAccountAction('auth.totp.enabled');
  const disable = useAccountAction(null);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('auth.totp.title')}</h3>
      <p className="text-xs text-muted-foreground">
        {enabled ? t('auth.totp.enabled') : t('auth.totp.disabled')}
      </p>
      {enrollment !== null && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            run(async () => {
              await confirmTotp({ challenge: enrollment.challenge, code });
              setEnrollment(null);
              setCode('');
            });
          }}
        >
          <p className="text-xs">{t('auth.totp.scan')}</p>
          <Field>
            <Label htmlFor="account-totp-secret">{t('auth.totp.secret')}</Label>
            <Input id="account-totp-secret" value={enrollment.secret} readOnly />
          </Field>
          <Button asChild variant="link" className="self-start px-0">
            <a href={enrollment.uri}>{t('auth.totp.openApp')}</a>
          </Button>
          <Field>
            <Label htmlFor="account-totp-code">{t('auth.field.code')}</Label>
            <Input
              id="account-totp-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </Field>
          <ErrorNote error={error} />
          <Button type="submit" disabled={pending} className="self-start">
            {t('auth.totp.confirm')}
          </Button>
        </form>
      )}
      {!enabled && enrollment === null && (
        <Button
          variant="outline"
          className="self-start"
          disabled={pending}
          onClick={() =>
            run(async () => {
              setEnrollment(await beginTotp());
            })
          }
        >
          {t('auth.totp.setup')}
        </Button>
      )}
      {enabled && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            disable.run(async () => {
              await disableTotp(password);
              setPassword('');
            });
          }}
        >
          <Field>
            <Label htmlFor="account-totp-password">{t('auth.field.currentPassword')}</Label>
            <Input
              id="account-totp-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
          <ErrorNote error={disable.error} />
          <Button type="submit" variant="outline" disabled={disable.pending} className="self-start">
            {t('auth.totp.disable')}
          </Button>
        </form>
      )}
    </section>
  );
};

const PasskeySection = ({ count }: { count: number }) => {
  const [password, setPassword] = useState('');
  const add = useAccountAction('auth.passkeys.added');
  const remove = useAccountAction(null);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('auth.passkeys.title')}</h3>
      <p className="text-xs text-muted-foreground">{t('auth.passkeys.registered', { count })}</p>
      {passkeysSupported() ? (
        <Button
          variant="outline"
          className="self-start"
          disabled={add.pending}
          onClick={() => add.run(registerPasskey)}
        >
          {t('auth.passkeys.add')}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">{t('auth.passkeys.unsupported')}</p>
      )}
      <ErrorNote error={add.error} />
      {count > 0 && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            remove.run(async () => {
              await clearPasskeys(password);
              setPassword('');
            });
          }}
        >
          <Field>
            <Label htmlFor="account-passkey-password">{t('auth.field.currentPassword')}</Label>
            <Input
              id="account-passkey-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </Field>
          <ErrorNote error={remove.error} />
          <Button type="submit" variant="outline" disabled={remove.pending} className="self-start">
            {t('auth.passkeys.removeAll')}
          </Button>
        </form>
      )}
    </section>
  );
};

const UsersSection = ({ self }: { self: Account }) => {
  const { data: users = [] } = useQuery({ queryKey: USERS_KEY, queryFn: listUsers });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState(false);
  const { error, pending, run } = useAccountAction(null);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('auth.users.title')}</h3>
      <ul className="flex flex-col gap-1">
        {users.map((user) => (
          <li key={user.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {user.username}
              {user.admin && (
                <span className="ms-2 text-xs text-muted-foreground">{t('auth.users.admin')}</span>
              )}
            </span>
            {user.id !== self.id && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => run(() => deleteUser(user.id))}
              >
                {t('auth.users.remove', { username: user.username })}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            await createUser({ username, password, admin });
            setUsername('');
            setPassword('');
            setAdmin(false);
          });
        }}
      >
        <Field>
          <Label htmlFor="account-new-username">{t('auth.field.username')}</Label>
          <Input
            id="account-new-username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
            required
          />
        </Field>
        <Field>
          <Label htmlFor="account-new-user-password">{t('auth.field.password')}</Label>
          <Input
            id="account-new-user-password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            minLength={10}
            required
          />
        </Field>
        <Label className="gap-2">
          <Checkbox checked={admin} onCheckedChange={(value) => setAdmin(value === true)} />
          {t('auth.users.admin')}
        </Label>
        <ErrorNote error={error} />
        <Button type="submit" disabled={pending} className="self-start">
          {t('auth.users.add')}
        </Button>
      </form>
      <Separator />
      <ProfilesSection users={users} />
    </section>
  );
};

const ProfilesSection = ({ users }: { users: Account[] }) => {
  const { data: profiles = [] } = useQuery({ queryKey: PROFILES_KEY, queryFn: listProfileOwners });
  const { error, pending, run } = useAccountAction(null);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('auth.profiles.title')}</h3>
      <p className="text-xs text-muted-foreground">{t('auth.profiles.description')}</p>
      <ul className="flex flex-col gap-2">
        {profiles.map((profile) => (
          <li key={profile.name} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate">{profile.name}</span>
            <Select
              value={profile.owner ?? UNASSIGNED}
              disabled={pending}
              onValueChange={(value) =>
                run(() =>
                  assignProfile({
                    profile: profile.name,
                    owner: value === UNASSIGNED ? null : value,
                  }),
                )
              }
            >
              <SelectTrigger
                className="w-40"
                aria-label={t('auth.profiles.owner', { profile: profile.name })}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNASSIGNED}>{t('auth.profiles.unassigned')}</SelectItem>
                {users.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.username}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </li>
        ))}
      </ul>
      <ErrorNote error={error} />
    </section>
  );
};

/**
 * Account and security controls. Renders nothing unless the self-hosted
 * server requires a login, so the desktop app and open servers never see it.
 */
export const AccountSettings = () => {
  useTranslation();
  const { data: status } = useQuery({
    queryKey: AUTH_STATUS_KEY,
    queryFn: loadAuthStatus,
    retry: false,
    staleTime: Infinity,
  });
  const enabled = status?.enabled === true;
  const { data: account } = useQuery({
    queryKey: ACCOUNT_KEY,
    queryFn: loadAccount,
    enabled,
  });
  const signOut = useAccountAction(null);

  if (!enabled || account === undefined) {
    return null;
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="self-start">
          {t('auth.account.open')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('auth.account.open')}</DialogTitle>
          <DialogDescription>
            {t('auth.account.signedInAs', { username: account.username })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          <PasswordSection />
          <Separator />
          <TotpSection enabled={account.totp} />
          <Separator />
          <PasskeySection count={account.passkeys} />
          {account.admin && (
            <>
              <Separator />
              <UsersSection self={account} />
            </>
          )}
          <Separator />
          <Button
            variant="outline"
            className="self-start"
            disabled={signOut.pending}
            onClick={() =>
              signOut.run(async () => {
                await logout();
                window.location.reload();
              })
            }
          >
            {t('auth.action.signOut')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};
