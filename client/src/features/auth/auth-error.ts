import { AuthApiError } from '@/bridge/auth';
import { t } from '@/i18n';

export const describeAuthError = (error: unknown): string => {
  if (error instanceof AuthApiError) {
    return describeApiError(error);
  }
  if (error instanceof DOMException) {
    return t('auth.error.passkey');
  }
  return t('auth.error.failed', { message: error instanceof Error ? error.message : '' });
};

const describeApiError = (error: AuthApiError): string => {
  switch (error.status) {
    case 0:
      return t('auth.error.passkey');
    case 401:
      return t('auth.error.invalid');
    case 429:
      return t('auth.error.locked');
    default:
      return t('auth.error.failed', { message: error.message });
  }
};
