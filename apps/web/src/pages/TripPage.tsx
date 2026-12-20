import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LANGUAGES, type Language } from '@urlaub/domain';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, type TripDetail } from '../api.ts';
import { errorsByPath, Field } from '../components/Field.tsx';
import { Milestones } from '../components/Milestones.tsx';
import { useFormat } from '../format.ts';

/** Eine Reise braucht mindestens zwei Teilnehmende (02-domaenenmodell.md); der Server prüft das ebenfalls. */
const MIN_PARTICIPANTS = 2;

/** Solange Buchungen angefragt sind, fragt die Ansicht regelmäßig nach (Echtzeit per SSE folgt in Scheibe 7). */
const BOOKING_POLL_MS = 2_000;

export function useTrip(tripId: string) {
  return useQuery({
    queryKey: ['trip', tripId],
    queryFn: () => api.trip(tripId),
    refetchInterval: (query) => {
      const trip = query.state.data;
      return trip?.chosenOffer && trip.bookings.length < 2 ? BOOKING_POLL_MS : false;
    },
  });
}

/** Statusansicht „Unsere Reise“ (05-masken.md): Meilensteine, „Jetzt dran“, Teilnehmende, Verlauf. */
export function TripPage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const trip = useTrip(tripId);

  if (trip.isPending) return <p role="status">{t('app.loading')}</p>;
  if (trip.isError) {
    const notFound = trip.error instanceof ApiError && trip.error.status === 404;
    return (
      <section className="page">
        <p role="alert">{t(notFound ? 'trip.notFound' : 'app.error')}</p>
        <Link to="/">{t('trips.title')}</Link>
      </section>
    );
  }
  return <TripView trip={trip.data} />;
}

function TripView({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const organizer = trip.participants.find((p) => p.role === 'ORGANIZER');

  return (
    <section className="page" aria-labelledby="trip-title">
      <Link className="back" to="/">
        ‹ {t('trips.title')}
      </Link>
      <h1 id="trip-title">{trip.title}</h1>
      <p className="muted">
        #{trip.number} · {trip.destination} · {t('trips.people', { count: trip.participantCount })}
        {organizer && ` · ${t('trip.organizedBy', { name: organizer.name })}`}
      </p>
      {trip.departureDate && trip.returnDate && (
        <p>
          <strong>{t('trip.dates')}:</strong> {format.range(trip.departureDate, trip.returnDate)}
        </p>
      )}

      <Milestones status={trip.status} />
      <NowCard trip={trip} />

      {trip.chosenOffer && <ChosenTrip trip={trip} />}

      <h2>{t('trip.participants')}</h2>
      <Participants trip={trip} />

      {trip.activities.length > 0 && (
        <>
          <h2>{t('trip.activities')}</h2>
          <ul className="plain-list">
            {trip.activities.map((activity, index) => (
              <li key={index}>{activity}</li>
            ))}
          </ul>
        </>
      )}

      <h2>{t('trip.history')}</h2>
      <History trip={trip} />

      {trip.can['trip.delete'] && <DeleteTrip tripId={trip.id} />}
    </section>
  );
}

/** „Jetzt dran“: aktiver Prozessschritt, wer zuständig ist und der eine Hauptknopf */
function NowCard({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const step = trip.currentStep;
  if (!step) return <p className="empty">{t('trip.nothingToDo')}</p>;

  const isVote = step.key === 'vote';
  return (
    <div className="card now-card">
      <span className="eyebrow">{t('trip.nowTitle')}</span>
      <h2 className="now-title">
        <span aria-hidden="true">{step.lane === 'platform' ? '⚙️ ' : '👤 '}</span>
        {t(`steps.${step.key}`)}
      </h2>
      <p>
        {t(`lanes.${step.lane}`)}
        {isVote && ` · ${t('trip.until', { date: format.dateTime(trip.voteEndsAt) })}`}
      </p>
      {isVote && trip.proposals && (
        <Link className="primary" to={`/trips/${trip.id}/vote`}>
          {trip.voteRunning ? t('trip.voteNow') : t('trip.viewVote')}
        </Link>
      )}
      {step.key === 'compareOffers' &&
        (trip.can['offer.choose'] ? (
          <Link className="primary" to={`/trips/${trip.id}/offers`}>
            {t('trip.compareOffers')}
          </Link>
        ) : (
          <p className="hint">{t('trip.organizerComparing')}</p>
        ))}
      {step.key === 'payment' && <p className="hint">{t('trip.paymentComing')}</p>}
    </div>
  );
}

/** Gewähltes Angebot und Buchungsstand – Mitreisende sehen Status und Tickets, keine Beträge (¹⁰). */
function ChosenTrip({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const offer = trip.chosenOffer!;
  const kinds = ['ACCOMMODATION', 'RAIL'] as const;
  return (
    <>
      <h2>{t('trip.ourTrip')}</h2>
      <div className="card chosen">
        <p>
          <span aria-hidden="true">🛏 </span>
          <strong>{offer.accommodation.name}</strong> · {t(`rooms.${offer.room}`)}
        </p>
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
        <p>{t('offers.perPerson', { amount: format.money(offer.perPersonCents) })}</p>
        <h3 className="small-heading">{t('bookings.title')}</h3>
        <ul className="plain-list bookings" aria-live="polite">
          {kinds.map((kind) => {
            const booking = trip.bookings.find((b) => b.kind === kind);
            return (
              <li key={kind}>
                <strong>{t(`bookings.kind.${kind}`)}:</strong>{' '}
                {booking ? (
                  <>
                    {t(`bookings.status.${booking.status}`)}
                    {booking.status === 'RESERVED' &&
                      booking.reservedUntil &&
                      ` · ${t('bookings.until', { date: format.dateTime(booking.reservedUntil) })}`}
                    {booking.amountCents !== undefined && ` · ${format.money(booking.amountCents)}`}
                    {booking.ticket && <span className="hint">{booking.ticket}</span>}
                  </>
                ) : (
                  t('bookings.requested')
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function Participants({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: (participationId: string) => api.removeParticipant(trip.id, participationId),
    onSuccess: async (_data, participationId) => {
      const leftMyself = trip.participants.find((p) => p.id === participationId)?.isMe;
      await queryClient.invalidateQueries({ queryKey: leftMyself ? ['trips'] : ['trip', trip.id] });
      if (leftMyself) void navigate('/');
    },
  });

  return (
    <>
      <ul className="plain-list">
        {trip.participants.map((person) => {
          const allowed = person.isMe ? trip.can['participant.leave'] : trip.can['participant.remove'];
          const mayRemove = allowed && trip.participantCount > MIN_PARTICIPANTS;
          return (
            <li key={person.id} className="participant">
              <span>
                {person.name}
                {person.isMe && ` (${t('trip.you')})`} ·{' '}
                <span className="muted">{t(`roleInTrip.${person.role}`)}</span>
              </span>
              {mayRemove && person.role !== 'ORGANIZER' && (
                <button
                  type="button"
                  className="link-button"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        t(person.isMe ? 'trip.confirmLeave' : 'trip.confirmRemove', { name: person.name }),
                      )
                    )
                      remove.mutate(person.id);
                  }}
                >
                  {person.isMe ? t('trip.leave') : t('trip.remove', { name: person.name })}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {remove.isError && (
        <p role="alert" className="error">
          {remove.error.message}
        </p>
      )}
      {trip.can['participant.invite'] && <InviteForm tripId={trip.id} />}
    </>
  );
}

function InviteForm({ tripId }: { tripId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [person, setPerson] = useState({ name: '', email: '', language: 'de' as Language });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const invite = useMutation({
    mutationFn: () => api.invite(tripId, person),
    onSuccess: async () => {
      setPerson({ name: '', email: '', language: 'de' });
      setErrors({});
      await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
    },
    onError: (error) => {
      if (error instanceof ApiError) setErrors(errorsByPath(error.issues));
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    invite.mutate();
  };

  return (
    <details className="inline-form">
      <summary>{t('trip.invite')}</summary>
      <form onSubmit={submit} noValidate className="form">
        <Field id="invite-name" label={t('newTrip.name')} error={errors['name']}>
          {(p) => (
            <input
              {...p}
              value={person.name}
              onChange={(e) => setPerson({ ...person, name: e.target.value })}
            />
          )}
        </Field>
        <Field id="invite-email" label={t('newTrip.email')} error={errors['email']}>
          {(p) => (
            <input
              {...p}
              type="email"
              value={person.email}
              onChange={(e) => setPerson({ ...person, email: e.target.value })}
            />
          )}
        </Field>
        <Field id="invite-language" label={t('newTrip.language')}>
          {(p) => (
            <select
              {...p}
              value={person.language}
              onChange={(e) => setPerson({ ...person, language: e.target.value as Language })}
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {t(`languages.${lang}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <button type="submit" className="secondary" disabled={invite.isPending}>
          {t('trip.inviteSubmit')}
        </button>
      </form>
    </details>
  );
}

function History({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  if (trip.history.length === 0) return <p className="empty">{t('trip.noHistory')}</p>;
  return (
    <ul className="history">
      {trip.history.map((entry, index) => {
        const details = entry.details ?? {};
        const range =
          typeof details['startDate'] === 'string' && typeof details['endDate'] === 'string'
            ? format.range(details['startDate'], details['endDate'])
            : '';
        return (
          <li key={index}>
            <time dateTime={entry.at}>{format.dateTime(entry.at)}</time>{' '}
            {t(`history.${entry.action}`, {
              actor: entry.actorName,
              range,
              name: firstText(details['name'], details['accommodation'], details['partner']),
              text: typeof details['text'] === 'string' ? details['text'] : '',
              status: typeof details['to'] === 'string' ? t(`status.${details['to']}`) : '',
              defaultValue: entry.action,
            })}
          </li>
        );
      })}
    </ul>
  );
}

function DeleteTrip({ tripId }: { tripId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.deleteTrip(tripId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['trips'] });
      void navigate('/');
    },
  });
  return (
    <p>
      <button
        type="button"
        className="danger"
        disabled={remove.isPending}
        onClick={() => window.confirm(t('trip.confirmDelete')) && remove.mutate()}
      >
        {t('trip.delete')}
      </button>
    </p>
  );
}

function firstText(...values: unknown[]): string {
  return values.find((value): value is string => typeof value === 'string') ?? '';
}
