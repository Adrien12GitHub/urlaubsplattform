import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, type Offer } from '../api.ts';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';
import { useTrip } from './TripPage.tsx';

/** Fehlercodes, nach denen die Liste neu geladen wird (Maske 2: „Liste aktualisiert“) */
const REFRESH_ON = new Set(['offerExpired', 'offerSoldOut', 'offerOutdated']);

/** Maske 2 „Angebote vergleichen“ (Aufgabe 5, Organisator/in) */
export function OffersPage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const format = useFormat();
  const trip = useTrip(tripId);
  const offers = useQuery({
    queryKey: ['offers', tripId],
    queryFn: () => api.offers(tripId),
    enabled: trip.data?.can['offers.read'] === true,
  });
  usePageTitle(t('offers.title'));

  if (trip.isPending) return <p role="status">{t('app.loading')}</p>;
  if (trip.isError || !trip.data.can['offers.read']) {
    return (
      <section className="page">
        <p role="alert">{t('trip.notFound')}</p>
        <Link to="/">{t('trips.title')}</Link>
      </section>
    );
  }
  const canChoose = trip.data.can['offer.choose'];

  return (
    <section className="page" aria-labelledby="offers-title">
      <Link className="back" to={`/trips/${tripId}`}>
        ‹ {trip.data.title}
      </Link>
      <h1 id="offers-title">{t('offers.title')}</h1>
      <p className="muted">{t('offers.budget', { amount: format.money(trip.data.budgetPerPersonCents) })}</p>
      {offers.isPending && <p role="status">{t('app.loading')}</p>}
      {offers.isError && <p role="alert">{t('app.error')}</p>}
      {offers.data && (
        <OfferList
          tripId={tripId}
          offers={offers.data.offers}
          suggestedBudgetCents={offers.data.suggestedBudgetCents}
          canChoose={canChoose}
        />
      )}
    </section>
  );
}

interface OfferListProps {
  tripId: string;
  offers: Offer[];
  suggestedBudgetCents: number | null;
  canChoose: boolean;
}

function OfferList({ tripId, offers, suggestedBudgetCents, canChoose }: OfferListProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState('');
  const autoRefreshed = useRef(false);

  const reload = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['offers', tripId] }),
      queryClient.invalidateQueries({ queryKey: ['trip', tripId] }),
    ]);
  const refresh = useMutation({ mutationFn: () => api.refreshOffers(tripId), onSuccess: reload });
  const choose = useMutation({
    mutationFn: (offerId: string) => api.chooseOffer(tripId, offerId),
    onSuccess: async () => {
      await Promise.all([reload(), queryClient.invalidateQueries({ queryKey: ['trips'] })]);
      void navigate(`/trips/${tripId}`);
    },
    onError: (error) => {
      const code = error instanceof ApiError ? error.code : undefined;
      setNotice(code ? t(`errors.${code}`) : t('app.error'));
      if (code && REFRESH_ON.has(code)) refresh.mutate();
    },
  });
  const raise = useMutation({
    mutationFn: (cents: number) => api.raiseBudget(tripId, cents),
    onSuccess: async () => {
      setNotice(t('offers.budgetRaised'));
      await reload();
    },
  });

  const usable = offers.filter((o) => o.guaranteed && !o.outdated);
  // Keine gültigen Angebote (noch keine geladen, Preisgarantie abgelaufen): einmal automatisch frisch holen.
  useEffect(() => {
    if (canChoose && usable.length === 0 && !autoRefreshed.current) {
      autoRefreshed.current = true;
      refresh.mutate();
    }
  }, [canChoose, usable.length, refresh]);

  return (
    <>
      <p role="status" aria-live="polite" className={notice ? 'notice' : 'visually-hidden'}>
        {notice}
      </p>
      {refresh.isPending && <p role="status">{t('offers.loading')}</p>}
      {suggestedBudgetCents !== null && canChoose && (
        <div className="empty">
          <p>{t('offers.nothingInBudget')}</p>
          <button
            type="button"
            className="primary"
            disabled={raise.isPending}
            onClick={() => raise.mutate(suggestedBudgetCents)}
          >
            {t('offers.raiseBudget', { amount: format.money(suggestedBudgetCents) })}
          </button>
        </div>
      )}
      <ul className="card-list">
        {offers.map((offer) => (
          <li key={offer.id}>
            <OfferCard
              offer={offer}
              canChoose={canChoose}
              busy={choose.isPending}
              onChoose={() => {
                setNotice('');
                choose.mutate(offer.id);
              }}
            />
          </li>
        ))}
      </ul>
      {canChoose && offers.length > 0 && (
        <button
          type="button"
          className="link-button"
          disabled={refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          {t('offers.refresh')}
        </button>
      )}
    </>
  );
}

function OfferCard({
  offer,
  canChoose,
  busy,
  onChoose,
}: {
  offer: Offer;
  canChoose: boolean;
  busy: boolean;
  onChoose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const usable = offer.guaranteed && !offer.outdated;
  const headingId = `offer-${offer.id}`;
  return (
    <article
      className="card offer"
      data-tour={`offer-${offer.accommodation.name}`}
      aria-labelledby={headingId}
    >
      <h2 id={headingId} className="offer-title">
        {offer.accommodation.name}{' '}
        <span className="muted">
          <span aria-hidden="true">★ </span>
          {t('offers.rating', { rating: (offer.accommodation.ratingTenths / 10).toLocaleString() })}
        </span>
      </h2>
      <p>{t(`rooms.${offer.room}`)}</p>
      <p>
        <span aria-hidden="true">🚆 </span>
        {t('offers.train', {
          train: offer.train,
          from: offer.fromStation,
          departure: offer.departureTime,
          to: offer.toStation,
          arrival: offer.arrivalTime,
          platform: offer.platform,
        })}
      </p>
      <p className="offer-price">
        <strong>{format.money(offer.totalCents)}</strong>{' '}
        <span className="muted">{t('offers.perPerson', { amount: format.money(offer.perPersonCents) })}</span>
      </p>
      <p>
        <span className={offer.inBudget ? 'badge ok' : 'badge warn'}>
          <span aria-hidden="true">{offer.inBudget ? '✓ ' : '! '}</span>
          {offer.inBudget ? t('offers.inBudget') : t('offers.overBudget')}
        </span>
      </p>
      <p className="hint">
        {offer.outdated
          ? t('offers.outdated')
          : usable
            ? t('offers.guaranteedUntil', { time: format.time(offer.priceGuaranteedUntil) })
            : t('offers.expired')}
      </p>
      {canChoose && usable && offer.inBudget && (
        <button type="button" className="primary" disabled={busy} onClick={onChoose}>
          {t('offers.choose', { amount: format.money(offer.totalCents) })}
        </button>
      )}
    </article>
  );
}
