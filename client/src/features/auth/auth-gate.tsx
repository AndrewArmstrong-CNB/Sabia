import { useState, type FormEvent, type ReactNode } from 'react';

import logoUrl from '@/assets/images/logo.webp';
import {
  login,
  loginWithPasskey,
  loginWithTotp,
  passkeysSupported,
  redeemPairing,
  setupAdmin,
  type MfaChallenge,
} from '@/bridge/auth';
import { describeAuthError } from '@/features/auth/auth-error';
import { t, useTranslation } from '@/i18n';
import { Alert, AlertDescription } from '@/shared/components/ui/alert';
import { Button } from '@/shared/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/card';
import { Field, FieldGroup } from '@/shared/components/ui/field';
import { Input } from '@/shared/components/ui/input';
import { Label } from '@/shared/components/ui/label';

type AuthGateProps = {
  setupRequired: boolean;
  onSignedIn: () => void;
};

type FormProps = {
  onSignedIn: () => void;
};

const useAuthRequest = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(describeAuthError(caught));
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, run };
};

const AuthError = ({ error }: { error: string | null }) =>
  error === null ? null : (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

const Shell = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) => (
  <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-background p-4 text-foreground">
    <img src={logoUrl} className="w-56 max-w-full" alt="Sabiá" />
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description !== undefined && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  </main>
);

const TextField = ({
  id,
  label,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) => (
  <Field>
    <Label htmlFor={id}>{label}</Label>
    <Input id={id} required {...props} />
  </Field>
);

const CredentialsForm = ({
  setupRequired,
  onSignedIn,
  onMfa,
}: FormProps & { setupRequired: boolean; onMfa: (challenge: MfaChallenge) => void }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const { busy, error, run } = useAuthRequest();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (setupRequired) {
        await setupAdmin({ setupCode, username, password });
        onSignedIn();
        return;
      }
      const result = await login({ username, password });
      if (result.status === 'ok') {
        onSignedIn();
      } else {
        onMfa(result);
      }
    });
  };

  const signInWithPasskey = () =>
    run(async () => {
      await loginWithPasskey({ username });
      onSignedIn();
    });

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <FieldGroup>
        {setupRequired && (
          <TextField
            id="auth-setup-code"
            label={t('auth.field.setupCode')}
            value={setupCode}
            onChange={(event) => setSetupCode(event.target.value)}
            autoComplete="off"
          />
        )}
        <TextField
          id="auth-username"
          label={t('auth.field.username')}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username webauthn"
        />
        <TextField
          id="auth-password"
          label={t('auth.field.password')}
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete={setupRequired ? 'new-password' : 'current-password'}
          minLength={setupRequired ? 10 : undefined}
        />
      </FieldGroup>
      <AuthError error={error} />
      <Button type="submit" disabled={busy}>
        {setupRequired ? t('auth.action.createAdmin') : t('auth.action.signIn')}
      </Button>
      {!setupRequired && passkeysSupported() && (
        <Button
          type="button"
          variant="outline"
          disabled={busy || username === ''}
          onClick={() => void signInWithPasskey()}
        >
          {t('auth.action.usePasskey')}
        </Button>
      )}
    </form>
  );
};

const InviteForm = () => {
  const [invite, setInvite] = useState('');
  const { busy, error, run } = useAuthRequest();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await redeemPairing(invite);
      window.location.assign('/q');
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 border-t pt-4">
      <FieldGroup>
        <TextField
          id="auth-invite"
          label={t('auth.field.invite')}
          value={invite}
          onChange={(event) => setInvite(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </FieldGroup>
      <AuthError error={error} />
      <Button type="submit" variant="outline" disabled={busy || invite.trim() === ''}>
        {t('auth.action.useInvite')}
      </Button>
    </form>
  );
};

const MfaForm = ({ challenge, onSignedIn }: FormProps & { challenge: MfaChallenge }) => {
  const [code, setCode] = useState('');
  const { busy, error, run } = useAuthRequest();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      await loginWithTotp({ challenge: challenge.challenge, code });
      onSignedIn();
    });
  };

  const signInWithPasskey = () =>
    run(async () => {
      await loginWithPasskey({ challenge: challenge.challenge });
      onSignedIn();
    });

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {challenge.totp && (
        <TextField
          id="auth-code"
          label={t('auth.field.code')}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
        />
      )}
      <AuthError error={error} />
      {challenge.totp && (
        <Button type="submit" disabled={busy}>
          {t('auth.action.verify')}
        </Button>
      )}
      {challenge.passkey && passkeysSupported() && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void signInWithPasskey()}
        >
          {t('auth.action.usePasskey')}
        </Button>
      )}
    </form>
  );
};

const credentialsTitle = (setupRequired: boolean): string =>
  setupRequired ? t('auth.setup.title') : t('auth.signIn.title');

export const AuthGate = ({ setupRequired, onSignedIn }: AuthGateProps) => {
  useTranslation();
  const [mfa, setMfa] = useState<MfaChallenge | null>(null);

  if (mfa !== null) {
    return (
      <Shell title={t('auth.mfa.title')} description={t('auth.mfa.description')}>
        <MfaForm challenge={mfa} onSignedIn={onSignedIn} />
      </Shell>
    );
  }

  return (
    <Shell
      title={credentialsTitle(setupRequired)}
      description={setupRequired ? t('auth.setup.description') : undefined}
    >
      <CredentialsForm setupRequired={setupRequired} onSignedIn={onSignedIn} onMfa={setMfa} />
      {!setupRequired && <InviteForm />}
    </Shell>
  );
};
