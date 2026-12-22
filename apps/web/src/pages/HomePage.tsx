import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink } from 'react-router';
import { api, type CurrentUser } from '../api.ts';

/** Startseite je Rolle: Buchungsmanagement und Agent → offene Fälle, Leitung → Dashboard */
export function HomePage({ user }: { user: CurrentUser }) {
  return <Navigate to={user.globalRole === 'BOOKING_LEAD' ? '/dashboard' : '/cases'} replace />;
}

/** Navigation im Backoffice mit Anzahl offener Fälle und Freigaben */
export function BackofficeNav({ user }: { user: CurrentUser }) {
  const { t } = useTranslation();
  const cases = useQuery({
    queryKey: ['cases', '', 'open'],
    queryFn: () => api.cases({ query: '', status: 'open' }),
  });
  const approvals = useQuery({ queryKey: ['approvals', 'open'], queryFn: () => api.approvals('open') });
  return (
    <nav className="backoffice-nav" aria-label={t('backoffice.nav')}>
      {user.globalRole === 'BOOKING_LEAD' && <NavLink to="/dashboard">{t('dashboard.title')}</NavLink>}
      <NavLink to="/cases">{t('cases.titleCount', { count: cases.data?.length ?? 0 })}</NavLink>
      <NavLink to="/approvals">{t('approvals.titleCount', { count: approvals.data?.length ?? 0 })}</NavLink>
      <span className="muted">
        {user.displayName} · {t(`roles.${user.globalRole}`)}
      </span>
    </nav>
  );
}
