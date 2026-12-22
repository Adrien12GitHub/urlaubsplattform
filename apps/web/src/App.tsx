import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LANGUAGES, type Language } from '@urlaub/domain';
import { Fragment, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes } from 'react-router';
import { api, ApiError } from './api.ts';
import { DemoProvider } from './demo/DemoTour.tsx';
import { useFormat } from './format.ts';
import { setLanguage } from './i18n.ts';
import { useLiveUpdates } from './live.ts';
import { useFocusOnNavigation } from './page.ts';
import { ApprovalsPage } from './pages/ApprovalsPage.tsx';
import { CasePage } from './pages/CasePage.tsx';
import { CasesPage } from './pages/CasesPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { BackofficeNav, HomePage } from './pages/HomePage.tsx';
import { MeetingPointPage } from './pages/MeetingPointPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { NewTripPage } from './pages/NewTripPage.tsx';
import { OffersPage } from './pages/OffersPage.tsx';
import { PayPage } from './pages/PayPage.tsx';
import { ProcessPage } from './pages/ProcessPage.tsx';
import { TripPage } from './pages/TripPage.tsx';
import { TripsPage } from './pages/TripsPage.tsx';
import { VotePage } from './pages/VotePage.tsx';

export function useCurrentUser() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api.me();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
  });
}

export function App() {
  const { t } = useTranslation();
  const me = useCurrentUser();
  const format = useFormat();
  const updatedAt = useLiveUpdates(me.data?.id);
  useFocusOnNavigation();

  // Nach der Anmeldung gilt die Sprache der Person (Sofía: Englisch).
  useEffect(() => {
    if (me.data) setLanguage(me.data.language);
  }, [me.data]);

  return (
    <DemoProvider>
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <header className="app-header" data-user={me.data?.login}>
        <span className="app-name">{t('app.name')}</span>
        <span className="header-actions">
          <LanguageSwitch />
          {me.data && <LogoutButton />}
        </span>
      </header>
      {me.data?.globalRole && <BackofficeNav user={me.data} />}
      <p className="visually-hidden" aria-live="polite">
        {updatedAt && t('app.updated', { time: format.time(updatedAt.toISOString()) })}
      </p>
      <main id="main" tabIndex={-1}>
        {me.isPending ? (
          <p role="status">{t('app.loading')}</p>
        ) : me.isError ? (
          <p role="alert">{t('app.error')}</p>
        ) : (
          // Neue Person, neue Seite: Eingaben und Daten der vorigen dürfen nicht stehen bleiben.
          <Fragment key={me.data?.id}>
            <Routes>
              {/* Zahlseite des simulierten Zahlungsdienstes: ohne Anmeldung, berechtigt ist der Link */}
              <Route path="/pay/:linkId" element={<PayPage />} />
              <Route path="/login" element={me.data ? <Navigate to="/" replace /> : <LoginPage />} />
              {!me.data && <Route path="*" element={<Navigate to="/login" replace />} />}
              {me.data && me.data.globalRole === null && (
                <>
                  <Route path="/" element={<TripsPage />} />
                  <Route path="/trips/new" element={<NewTripPage />} />
                  <Route path="/trips/:tripId" element={<TripPage />} />
                  <Route path="/trips/:tripId/vote" element={<VotePage />} />
                  <Route path="/trips/:tripId/offers" element={<OffersPage />} />
                  <Route path="/trips/:tripId/meeting-point" element={<MeetingPointPage />} />
                </>
              )}
              {me.data && me.data.globalRole !== null && (
                <>
                  <Route path="/" element={<HomePage user={me.data} />} />
                  <Route path="/cases" element={<CasesPage />} />
                  <Route path="/cases/:caseId" element={<CasePage />} />
                  <Route path="/approvals" element={<ApprovalsPage />} />
                  <Route path="/trips/:tripId/process" element={<ProcessPage />} />
                  {me.data.globalRole === 'BOOKING_LEAD' && (
                    <Route path="/dashboard" element={<DashboardPage />} />
                  )}
                  <Route path="/trips/:tripId" element={<TripPage />} />
                </>
              )}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Fragment>
        )}
      </main>
    </DemoProvider>
  );
}

function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <label className="language-switch">
      <span className="visually-hidden">{t('app.language')}</span>
      <select value={i18n.language} onChange={(e) => setLanguage(e.target.value as Language)}>
        {LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {lang.toUpperCase()}
          </option>
        ))}
      </select>
    </label>
  );
}

function LogoutButton() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      // Daten der vorigen Person verwerfen; die Abfrage 'me' bleibt bestehen, an ihr hängt die App.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
      queryClient.setQueryData(['me'], null);
    },
  });
  return (
    <button
      type="button"
      className="header-button"
      onClick={() => logout.mutate()}
      disabled={logout.isPending}
    >
      {t('home.logout')}
    </button>
  );
}
