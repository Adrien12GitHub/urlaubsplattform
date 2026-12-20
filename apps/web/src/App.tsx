import { useQuery } from '@tanstack/react-query';
import { LANGUAGES, type Language } from '@urlaub/domain';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes } from 'react-router';
import { api, ApiError } from './api.ts';
import { setLanguage } from './i18n.ts';
import { HomePage } from './pages/HomePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';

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

  // Nach der Anmeldung gilt die Sprache der Person (Sofía: Englisch).
  useEffect(() => {
    if (me.data) setLanguage(me.data.language);
  }, [me.data]);

  return (
    <>
      <a className="skip-link" href="#main">
        {t('app.skipToContent')}
      </a>
      <header className="app-header">
        <span className="app-name">{t('app.name')}</span>
        <LanguageSwitch />
      </header>
      <main id="main" tabIndex={-1}>
        {me.isPending ? (
          <p role="status">{t('app.loading')}</p>
        ) : me.isError ? (
          <p role="alert">{t('app.error')}</p>
        ) : (
          <Routes>
            <Route path="/login" element={me.data ? <Navigate to="/" replace /> : <LoginPage />} />
            <Route
              path="/"
              element={me.data ? <HomePage user={me.data} /> : <Navigate to="/login" replace />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
    </>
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
