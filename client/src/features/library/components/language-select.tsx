import { getLanguageName, LANGUAGES } from '@/features/lyrics/lib/languages';
import { t } from '@/i18n';

export const AUTO_LANGUAGE = 'auto';

type LanguageSelectProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** A language the song already has that is not one of the listed ones. */
  currentCode?: string | null;
  /** Adds an empty first choice, for a pick that must be made on purpose. */
  required?: boolean;
};

export const LanguageSelect = ({
  id,
  value,
  onChange,
  currentCode = null,
  required = false,
}: LanguageSelectProps) => {
  const unlisted = currentCode !== null && !LANGUAGES.some(([code]) => code === currentCode);

  return (
    <select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-8 w-full rounded-md border border-input bg-input/20 px-2 text-xs dark:bg-input/30"
    >
      {required ? (
        <option value="" disabled>
          {t('library.language.choose')}
        </option>
      ) : null}
      <option value={AUTO_LANGUAGE}>{t('library.language.auto')}</option>
      {unlisted ? <option value={currentCode}>{getLanguageName(currentCode)}</option> : null}
      {LANGUAGES.map(([code]) => (
        <option key={code} value={code}>
          {getLanguageName(code)}
        </option>
      ))}
    </select>
  );
};
