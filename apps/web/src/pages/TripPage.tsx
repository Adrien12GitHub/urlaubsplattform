import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LANGUAGES, type Language } from '@urlaub/domain';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, type PaymentOverviewEntry, type TripDetail } from '../api.ts';
import { ErrorText } from '../components/ErrorText.tsx';
import { errorsByPath, Field } from '../components/Field.tsx';
import { MeetingPointCard, MeetingPointNow } from '../components/MeetingPointCard.tsx';
import { Milestones } from '../components/Milestones.tsx';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';

/** Eine Reise braucht mindestens zwei Teilnehmende (02-domaenenmodell.md); der Server prüft das ebenfalls. */
const MIN_PARTICIPANTS = 2;

/** Status als Text und Symbol – nie nur Farbe */
const PAYMENT_SYMBOL = { OPEN: '○', PAID: '✓', DECLINED: '✗' } as const;

export function useTrip(tripId: string) {
  return useQuery({ queryKey: ['trip', tripId], queryFn: () => api.trip(tripId) });
}

/** Statusansicht „Unsere Reise“ (05-masken.md): Meilensteine, „Jetzt dran“, Teilnehmende, Verlauf. */
export function TripPage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const trip = useTrip(tripId);
  usePageTitle(trip.data?.title);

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

      <div data-tour={`trip-${trip.status}`}>
        <Milestones status={trip.status} />
      </div>
      <NowCard trip={trip} />

      {trip.meetingPoint && <MeetingPointCard trip={trip} />}
      {trip.chosenOffer && <ChosenTrip trip={trip} />}
      {(trip.myPayment || trip.payments) && <Payments trip={trip} />}
      {(trip.can['case.report'] || trip.myReport) && <ReportProblem trip={trip} />}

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
  if (!step) {
    return <p className="empty">{t(trip.status === 'ALL_ABOARD' ? 'trip.allAboard' : 'trip.nothingToDo')}</p>;
  }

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
      {(step.key === 'payment' || step.key === 'resolveCase') && <PaymentNow trip={trip} />}
      {(step.key === 'meetingPoint' || step.key === 'meet') && <MeetingPointNow trip={trip} />}
    </div>
  );
}

/** „Jetzt dran“ beim Bezahlen: der eigene nächste Schritt */
function PaymentNow({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [search] = useSearchParams();
  const mine = trip.myPayment;
  if (!mine) return <p className="hint">{t('payments.linksComing')}</p>;
  // Zurück vom Zahlungsdienst, Webhook noch nicht da (z. B. verspätet): „wird geprüft“
  if (mine.status === 'OPEN' && search.get('payment') === 'submitted') {
    return <p role="status">{t('payments.checking')}</p>;
  }
  if (mine.status === 'OPEN' && mine.payUrl && trip.can['payment.pay']) {
    return (
      <a className="primary" data-tour="pay-now" href={mine.payUrl}>
        {t('payments.payNow', { amount: format.money(mine.amountCents) })}
      </a>
    );
  }
  if (mine.status === 'DECLINED') {
    // Bei gemeldetem Problem sagt die Karte „Wir kümmern uns“ alles Nötige.
    return trip.myReport?.status === 'OPEN' ? null : <p className="hint">{t('payments.declinedHint')}</p>;
  }
  return <p className="hint">{t('payments.waitingForOthers')}</p>;
}

/** Zahlung: eigener Anteil (alle) und – für die Organisation – wer bezahlt hat, ohne Zahlungsdetails (¹¹) */
function Payments({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const mine = trip.myPayment;
  return (
    <>
      <h2>{t('payments.title')}</h2>
      <div
        className="card"
        aria-live="polite"
        data-tour="payments"
        data-paid={trip.payments?.filter((p) => p.status === 'PAID').length}
      >
        {mine && (
          <p>
            <strong>{t('payments.myShare')}:</strong> {format.money(mine.amountCents)} ·{' '}
            <PaymentStatusText status={mine.status} />
            {mine.method && ` · ${t(`paymentMethods.${mine.method}`)}`}
          </p>
        )}
        {trip.payments && (
          <>
            <h3 className="small-heading">
              {t('payments.whoPaid', {
                paid: trip.payments.filter((p) => p.status === 'PAID').length,
                total: trip.payments.length,
              })}
            </h3>
            <ul className="plain-list">
              {trip.payments.map((payment) => (
                <PaymentRow key={payment.name} payment={payment} />
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function PaymentRow({ payment }: { payment: PaymentOverviewEntry }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <li>
      {payment.name}
      {payment.isMe && ` (${t('trip.you')})`}: <PaymentStatusText status={payment.status} />
      {payment.method && ` · ${t(`paymentMethods.${payment.method}`)}`}
      {payment.amountCents !== undefined && ` · ${format.money(payment.amountCents)}`}
    </li>
  );
}

function PaymentStatusText({ status }: { status: keyof typeof PAYMENT_SYMBOL }) {
  const { t } = useTranslation();
  return (
    <span className={`payment-status payment-${status.toLowerCase()}`}>
      <span aria-hidden="true">{PAYMENT_SYMBOL[status]} </span>
      {t(`paymentStatus.${status}`)}
    </span>
  );
}

/** „Problem melden“ – Kund:innen sehen danach nur „Wir kümmern uns“, nie Notizen oder Fallinhalt */
function ReportProblem({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState('');
  const [error, setError] = useState<string | undefined>();
  const report = useMutation({
    mutationFn: () => api.reportProblem(trip.id, problem),
    onSuccess: async () => {
      setProblem('');
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? (err.issues[0]?.message ?? err.code ?? 'unknown') : 'unknown'),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    report.mutate();
  };

  if (trip.myReport?.status === 'OPEN') {
    return (
      <div className="card report-status" role="status" data-tour="report-open">
        <h2 className="now-title">
          <span aria-hidden="true">🛟 </span>
          {t('report.onItTitle')}
        </h2>
        <p>{t('report.onIt')}</p>
      </div>
    );
  }
  return (
    <>
      {trip.myReport?.status === 'RESOLVED' && (
        <p className="hint" role="status">
          <span aria-hidden="true">✓ </span>
          {t('report.resolved')}
        </p>
      )}
      {trip.can['case.report'] && (
        <details className="inline-form" data-tour="report">
          <summary>{t('report.title')}</summary>
          <form onSubmit={submit} noValidate className="form">
            <Field id="report-problem" label={t('report.label')} hint={t('report.hint')} error={error}>
              {(p) => (
                <textarea {...p} rows={3} value={problem} onChange={(e) => setProblem(e.target.value)} />
              )}
            </Field>
            <button type="submit" className="secondary" disabled={report.isPending}>
              {t('report.submit')}
            </button>
          </form>
        </details>
      )}
    </>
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
                    {booking.ticket && (
                      <span className="hint">
                        {booking.ticket.train
                          ? t('bookings.trainTicket', {
                              train: booking.ticket.train,
                              count: booking.ticket.seats ?? 0,
                              reference: booking.ticket.reference,
                            })
                          : t('bookings.reservation', { reference: booking.ticket.reference })}
                      </span>
                    )}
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
      {remove.isError && <ErrorText error={remove.error} />}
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
              place: firstText(details['place']),
              time: firstText(details['time']),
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
