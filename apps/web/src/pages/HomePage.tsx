import { useTranslation } from 'react-i18next';
import type { CurrentUser } from '../api.ts';

/** Startseite für das Backoffice; die Arbeitsansichten folgen in Scheibe 5. */
export function HomePage({ user }: { user: CurrentUser }) {
  const { t } = useTranslation();
  const firstName = user.displayName.split(' ')[0] ?? user.displayName;

  return (
    <section className="page" aria-labelledby="home-title">
      <h1 id="home-title">{t('home.greeting', { name: firstName })}</h1>
      <p>{t('home.signedInAs', { name: user.displayName })}</p>
      {user.globalRole && <p>{t('home.role', { role: t(`roles.${user.globalRole}`) })}</p>}
      <p>{t('home.nextSlice')}</p>
    </section>
  );
}
