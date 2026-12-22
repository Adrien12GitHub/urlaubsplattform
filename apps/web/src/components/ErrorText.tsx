import { useTranslation } from 'react-i18next';
import { ApiError } from '../api-error.ts';

/**
 * Fehler einer Aktion in der Sprache der Oberfläche. Die Texte der API sind deutsch und nur für Entwickler:innen –
 * angezeigt wird immer eine Übersetzung.
 */
export function ErrorText({ error }: { error: unknown }) {
  const { t, i18n } = useTranslation();
  const key = errorKey(error);
  const isTranslated: (candidate: string) => boolean = (candidate) => i18n.exists(candidate);
  return (
    <p role="alert" className="error">
      {t(isTranslated(key) ? key : 'app.error')}
    </p>
  );
}

function errorKey(error: unknown): string {
  if (!(error instanceof ApiError)) return 'app.error';
  const code = error.issues[0]?.message ?? error.code;
  if (code) return `errors.${code}`;
  return error.status === 409 ? 'errors.conflict' : 'app.error';
}
