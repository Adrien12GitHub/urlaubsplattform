import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, type CurrentUser } from '../api.ts';

export function HomePage({ user }: { user: CurrentUser }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const logout = useMutation({
    mutationFn: api.logout,
    onSuccess: () => queryClient.setQueryData(['me'], null),
  });

  const firstName = user.displayName.split(' ')[0] ?? user.displayName;

  return (
    <section className="page" aria-labelledby="home-title">
      <h1 id="home-title">{t('home.greeting', { name: firstName })}</h1>
      <p>{t('home.signedInAs', { name: user.displayName })}</p>
      <p>
        {user.globalRole
          ? t('home.role', { role: t(`roles.${user.globalRole}`) })
          : t('home.role', { role: t('home.customerRole') })}
      </p>
      <p>{t('home.nextSlice')}</p>
      <button type="button" className="secondary" onClick={() => logout.mutate()} disabled={logout.isPending}>
        {t('home.logout')}
      </button>
    </section>
  );
}
