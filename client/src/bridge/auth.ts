/**
 * Browser sign-in for the self-hosted server (`NIGHTINGALE_AUTH=true`). The
 * desktop build never talks to these endpoints, and a server without
 * authentication reports `enabled: false`.
 */

import { z } from 'zod';

export class AuthApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
  }
}

const errorBodySchema = z.object({ error: z.string() });

const statusSchema = z.object({
  enabled: z.boolean(),
  setupRequired: z.boolean().optional(),
  authenticated: z.boolean().optional(),
});

const okSchema = z.object({ status: z.literal('ok') });

const loginSchema = z.discriminatedUnion('status', [
  okSchema,
  z.object({
    status: z.literal('mfa'),
    challenge: z.string(),
    totp: z.boolean(),
    passkey: z.boolean(),
  }),
]);

const accountSchema = z.object({
  id: z.string(),
  username: z.string(),
  admin: z.boolean(),
  totp: z.boolean(),
  passkeys: z.number(),
});

const totpEnrollmentSchema = z.object({
  challenge: z.string(),
  secret: z.string(),
  uri: z.string(),
});

const hasPublicKey = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && 'publicKey' in value;

const creationOptionsSchema = z.object({
  challenge: z.string(),
  options: z.custom<{ publicKey: PublicKeyCredentialCreationOptionsJSON }>(hasPublicKey),
});

const requestOptionsSchema = z.object({
  challenge: z.string(),
  options: z.custom<{ publicKey: PublicKeyCredentialRequestOptionsJSON }>(hasPublicKey),
});

const profileOwnerSchema = z.object({ name: z.string(), owner: z.string().nullable() });

export type ProfileOwner = z.infer<typeof profileOwnerSchema>;
export type AuthStatus = z.infer<typeof statusSchema>;
export type LoginResult = z.infer<typeof loginSchema>;
export type MfaChallenge = Extract<LoginResult, { status: 'mfa' }>;
export type Account = z.infer<typeof accountSchema>;
export type TotpEnrollment = z.infer<typeof totpEnrollmentSchema>;

async function request<S extends z.ZodType>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  schema: S,
  body?: unknown,
): Promise<z.infer<S>> {
  const init: RequestInit =
    body === undefined
      ? { method }
      : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const response = await fetch(`/api/auth${path}`, init);
  const data: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = errorBodySchema.safeParse(data);
    throw new AuthApiError(response.status, parsed.success ? parsed.data.error : '');
  }

  return schema.parse(data);
}

export const passkeysSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.PublicKeyCredential !== 'undefined' &&
  typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function';

export const loadAuthStatus = (): Promise<AuthStatus> => request('GET', '/status', statusSchema);

export const setupAdmin = (input: { setupCode: string; username: string; password: string }) =>
  request('POST', '/setup', okSchema, input);

export const login = (input: { username: string; password: string }): Promise<LoginResult> =>
  request('POST', '/login', loginSchema, input);

export const loginWithTotp = (input: { challenge: string; code: string }) =>
  request('POST', '/login/totp', okSchema, input);

export const redeemPairing = (code: string) => request('POST', '/pair/redeem', okSchema, { code });

export const logout = () => request('POST', '/logout', okSchema);

export const loadAccount = (): Promise<Account> => request('GET', '/me', accountSchema);

export const changePassword = (input: { password: string; newPassword: string }) =>
  request('POST', '/password', okSchema, input);

export const beginTotp = (): Promise<TotpEnrollment> =>
  request('POST', '/totp/begin', totpEnrollmentSchema);

export const confirmTotp = (input: { challenge: string; code: string }) =>
  request('POST', '/totp/confirm', okSchema, input);

export const disableTotp = (password: string) =>
  request('POST', '/totp/disable', okSchema, { password });

export const clearPasskeys = (password: string) =>
  request('POST', '/passkey/clear', okSchema, { password });

export const listUsers = (): Promise<Account[]> => request('GET', '/users', z.array(accountSchema));

export const createUser = (input: { username: string; password: string; admin: boolean }) =>
  request('POST', '/users', accountSchema, input);

export const deleteUser = (id: string) =>
  request('DELETE', `/users/${encodeURIComponent(id)}`, okSchema);

export const listProfileOwners = (): Promise<ProfileOwner[]> =>
  request('GET', '/profiles', z.array(profileOwnerSchema));

export const assignProfile = (input: { profile: string; owner: string | null }) =>
  request('POST', '/profiles', okSchema, input);

export async function registerPasskey(): Promise<void> {
  const start = await request('POST', '/passkey/register/start', creationOptionsSchema);
  const credential = await navigator.credentials.create({
    publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(start.options.publicKey),
  });

  if (!(credential instanceof PublicKeyCredential)) {
    throw new AuthApiError(0, '');
  }

  await request('POST', '/passkey/register/finish', okSchema, {
    challenge: start.challenge,
    credential: credential.toJSON(),
  });
}

/**
 * Signs in with a passkey: as the second step after a password (`challenge`)
 * or on its own for the given `username`.
 */
export async function loginWithPasskey(
  input: { challenge: string } | { username: string },
): Promise<void> {
  const start = await request('POST', '/login/passkey/start', requestOptionsSchema, input);
  const credential = await navigator.credentials.get({
    publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(start.options.publicKey),
  });

  if (!(credential instanceof PublicKeyCredential)) {
    throw new AuthApiError(0, '');
  }

  await request('POST', '/login/passkey/finish', okSchema, {
    challenge: start.challenge,
    credential: credential.toJSON(),
  });
}
