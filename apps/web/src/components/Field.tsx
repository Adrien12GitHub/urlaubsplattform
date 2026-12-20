import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export interface ControlProps {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
}

interface FieldProps {
  id: string;
  label: string;
  /** Übersetzungsschlüssel unter `errors.` */
  error?: string | undefined;
  hint?: string;
  children: (props: ControlProps) => ReactNode;
}

/** Beschriftung, Hinweis und Fehler am Feld – per aria-describedby mit dem Eingabefeld verknüpft. */
export function Field({ id, label, error, hint, children }: FieldProps) {
  const { t } = useTranslation();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={error ? 'field has-error' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {hint && (
        <span id={hintId} className="hint">
          {hint}
        </span>
      )}
      {children({
        id,
        'aria-invalid': Boolean(error),
        ...(describedBy && { 'aria-describedby': describedBy }),
      })}
      {error && (
        <span id={errorId} className="field-error">
          <span aria-hidden="true">⚠ </span>
          {t(`errors.${error}`)}
        </span>
      )}
    </div>
  );
}

/** Fehler nach Pfad (`proposals.0.startDate`) für den schnellen Zugriff im Formular */
export function errorsByPath(issues: readonly { path: string | readonly PropertyKey[]; message: string }[]) {
  const map: Record<string, string> = {};
  for (const issue of issues) {
    const path = typeof issue.path === 'string' ? issue.path : issue.path.map(String).join('.');
    map[path] ??= issue.message;
  }
  return map;
}
