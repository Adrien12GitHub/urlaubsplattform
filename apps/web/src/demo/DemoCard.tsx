import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api.ts';
import { ErrorText } from '../components/ErrorText.tsx';
import { useDemo } from './context.ts';

/** Einstieg auf der Anmeldeseite: geführte Demo starten oder alles zurücksetzen – nur im Demo-Modus */
export function DemoCard() {
  const { t } = useTranslation();
  const { enabled, touring, start } = useDemo();
  const queryClient = useQueryClient();
  const launch = useMutation({ mutationFn: start });
  const reset = useMutation({
    mutationFn: api.resetDemo,
    onSuccess: () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'demo' }),
  });
  if (!enabled || touring) return null;

  const busy = launch.isPending || reset.isPending;
  return (
    <section className="card demo-card" aria-labelledby="demo-title">
      <h2 id="demo-title" className="now-title">
        {t('demo.title')}
      </h2>
      <p>{t('demo.intro')}</p>
      <div className="button-row">
        <button type="button" className="primary" disabled={busy} onClick={() => launch.mutate()}>
          <span aria-hidden="true">▶&nbsp;</span>
          {t('demo.start')}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => window.confirm(t('demo.confirmReset')) && reset.mutate()}
        >
          {t('demo.reset')}
        </button>
      </div>
      <p role="status">
        {launch.isPending && t('demo.preparing')}
        {reset.isPending && t('demo.resetting')}
        {reset.isSuccess && t('demo.resetDone')}
      </p>
      {(launch.isError || reset.isError) && <ErrorText error={launch.error ?? reset.error} />}
    </section>
  );
}
