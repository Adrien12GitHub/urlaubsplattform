import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { NavigationType, useLocation, useNavigationType } from 'react-router';

/** Seitentitel im Browser-Tab – das Erste, was Screenreader von einer Seite vorlesen */
export function usePageTitle(title: string | undefined): void {
  const { t } = useTranslation();
  const appName = t('app.name');
  useEffect(() => {
    document.title = title ? `${title} · ${appName}` : appName;
  }, [title, appName]);
}

/**
 * Nach einem Seitenwechsel steht der Fokus am Anfang des Inhalts – wie bei einer neu geladenen Seite. Sonst bliebe er
 * auf dem verschwundenen Link, und Tastatur und Screenreader begännen wieder ganz oben.
 */
export function useFocusOnNavigation(): void {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    // Bei Zurück/Vor stellt der Browser die Scrollposition selbst wieder her.
    if (navigationType !== NavigationType.Pop) window.scrollTo(0, 0);
    // In der geführten Demo bleibt der Fokus in der Regie-Leiste.
    if (document.activeElement?.closest('[data-keep-focus]')) return;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [pathname, navigationType]);
}
