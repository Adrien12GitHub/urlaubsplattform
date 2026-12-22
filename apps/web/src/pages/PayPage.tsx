import { useMutation, useQuery } from '@tanstack/react-query';
import { PAYMENT_METHODS, type PaymentMethod } from '@urlaub/domain';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api, ApiError, type TestCard } from '../api.ts';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';

/** Testkarten der Simulation – angezeigt werden nur die öffentlich bekannten Testnummern, eingegeben wird nichts. */
const TEST_CARDS: Record<TestCard, string> = {
  success: '4242 4242 4242 4242',
  decline: '4000 0000 0000 0002',
};

/**
 * Zahlseite des simulierten Zahlungsdienstleisters (Fremdsystem). Ohne Anmeldung erreichbar: Berechtigt ist, wer den
 * Link hat – wie bei echten Zahlungslinks. Die App erfährt das Ergebnis per Webhook, nicht von dieser Seite.
 */
export function PayPage() {
  const { linkId = '' } = useParams();
  const { t } = useTranslation();
  const format = useFormat();
  usePageTitle(t('pay.title'));
  const link = useQuery({
    queryKey: ['paymentLink', linkId],
    queryFn: () => api.paymentLink(linkId),
    retry: false,
  });
  const [chosen, setMethod] = useState<PaymentMethod>('CARD');
  const [testCard, setTestCard] = useState<TestCard>('success');
  // „Andere Zahlart“: Der Link erlaubt dann keine Karte – angeboten wird nur, was der Link zulässt.
  const allowed = PAYMENT_METHODS.filter((value) => link.data?.methods.includes(value) ?? true);
  const method = allowed.includes(chosen) ? chosen : (allowed[0] ?? chosen);
  const pay = useMutation({
    mutationFn: () => api.payLink(linkId, method, method === 'CARD' ? testCard : undefined),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    pay.mutate();
  };

  return (
    <section className="page pay-page" aria-labelledby="pay-title">
      <p className="test-banner" role="note">
        <span aria-hidden="true">🧪 </span>
        {t('pay.testMode')}
      </p>
      <h1 id="pay-title">{t('pay.title')}</h1>
      {link.isPending && <p role="status">{t('app.loading')}</p>}
      {link.isError && (
        <p role="alert">
          {link.error instanceof ApiError && link.error.status === 404 ? t('pay.notFound') : t('app.error')}
        </p>
      )}
      {link.data && pay.data && (
        <div className="card" role="status" data-tour={`pay-${pay.data.outcome}`}>
          <h2 className="now-title">
            <span aria-hidden="true">{pay.data.outcome === 'succeeded' ? '✓ ' : '✗ '}</span>
            {pay.data.outcome === 'succeeded' ? t('pay.succeeded') : t('pay.declined')}
          </h2>
          <a className="primary" href={pay.data.returnUrl}>
            {t('pay.back')}
          </a>
        </div>
      )}
      {link.data && !pay.data && !link.data.open && (
        <div className="card">
          <p role="alert">{t('pay.used')}</p>
          <a href={link.data.returnUrl}>{t('pay.back')}</a>
        </div>
      )}
      {link.data && !pay.data && link.data.open && (
        <form className="card" data-tour="pay-form" onSubmit={submit}>
          <p className="muted">{link.data.description}</p>
          <p className="offer-price">
            <strong>{format.money(link.data.amountCents)}</strong>
          </p>
          <fieldset>
            <legend>{t('pay.method')}</legend>
            {allowed.map((value) => (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name="method"
                  value={value}
                  checked={method === value}
                  onChange={() => setMethod(value)}
                />
                {t(`paymentMethods.${value}`)}
              </label>
            ))}
          </fieldset>
          {method === 'CARD' && (
            <fieldset>
              <legend>{t('pay.testCard')}</legend>
              {(Object.keys(TEST_CARDS) as TestCard[]).map((value) => (
                <label key={value} className="choice">
                  <input
                    type="radio"
                    name="testCard"
                    value={value}
                    checked={testCard === value}
                    onChange={() => setTestCard(value)}
                  />
                  {t(`pay.cards.${value}`, { number: TEST_CARDS[value] })}
                </label>
              ))}
            </fieldset>
          )}
          {pay.isError && (
            <p role="alert" className="error">
              {pay.error instanceof ApiError && pay.error.code
                ? t(`errors.${pay.error.code}`)
                : t('app.error')}
            </p>
          )}
          <button type="submit" className="primary" data-tour="pay-submit" disabled={pay.isPending}>
            {t('pay.submit', { amount: format.money(link.data.amountCents) })}
          </button>
        </form>
      )}
    </section>
  );
}
