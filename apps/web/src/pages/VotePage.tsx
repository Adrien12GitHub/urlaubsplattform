import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, type TripDetail } from '../api.ts';
import { ErrorText } from '../components/ErrorText.tsx';
import { errorsByPath, Field } from '../components/Field.tsx';
import { fromLocalInput, toLocalInput, useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';
import { useTrip } from './TripPage.tsx';

const STEPS = ['dates', 'duration', 'destination', 'activities'] as const;
type Step = (typeof STEPS)[number];
const REOPEN_DAYS = 3;

/** Maske 1 „Termine abstimmen“: 4 Schritte für die Aufgaben 1–4 (A7, A20); Organisatorin schließt ab. */
export function VotePage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const trip = useTrip(tripId);

  if (trip.isPending) return <p role="status">{t('app.loading')}</p>;
  if (trip.isError || !trip.data.proposals) {
    return (
      <section className="page">
        <p role="alert">{t('trip.notFound')}</p>
        <Link to="/">{t('trips.title')}</Link>
      </section>
    );
  }
  return <VoteView trip={trip.data} proposals={trip.data.proposals} />;
}

type Proposals = NonNullable<TripDetail['proposals']>;

function VoteView({ trip, proposals }: { trip: TripDetail; proposals: Proposals }) {
  const { t } = useTranslation();
  const format = useFormat();
  const [stepIndex, setStepIndex] = useState(0);
  const step: Step = STEPS[stepIndex] ?? 'dates';
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // Beim Schrittwechsel den Fokus auf die neue Überschrift setzen, damit Screenreader den Wechsel ansagen.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [stepIndex]);

  usePageTitle(t(`vote.steps.${step}`));
  const readOnly = !trip.voteRunning;
  return (
    <section className="page" aria-labelledby="vote-title">
      <Link className="back" to={`/trips/${trip.id}`}>
        ‹ {trip.title}
      </Link>
      <p className="eyebrow">{t('vote.progress', { current: stepIndex + 1, total: STEPS.length })}</p>
      <h1 id="vote-title" ref={headingRef} tabIndex={-1}>
        {t(`vote.steps.${step}`)}
      </h1>
      <ol className="stepper" aria-hidden="true">
        {STEPS.map((s, i) => (
          <li key={s} className={i < stepIndex ? 'done' : i === stepIndex ? 'current' : ''} />
        ))}
      </ol>
      {readOnly ? (
        <p className="notice" role="status">
          {trip.status === 'PLANNING' ? t('vote.ended') : t('vote.closed')}
        </p>
      ) : (
        <p className="muted">{t('trip.until', { date: format.dateTime(trip.voteEndsAt) })}</p>
      )}

      {step === 'dates' && <DatesStep trip={trip} proposals={proposals} readOnly={readOnly} />}
      {step === 'duration' && <DurationStep proposals={proposals} />}
      {step === 'destination' && <DestinationStep trip={trip} />}
      {step === 'activities' && <ActivitiesStep trip={trip} />}

      <div className="step-nav">
        {stepIndex > 0 && (
          <button type="button" className="secondary" onClick={() => setStepIndex(stepIndex - 1)}>
            {t('vote.back')}
          </button>
        )}
        {stepIndex < STEPS.length - 1 ? (
          <button type="button" className="primary" onClick={() => setStepIndex(stepIndex + 1)}>
            {step === 'dates' ? t('vote.next') : t('vote.fine')}
          </button>
        ) : (
          <Link className="primary" to={`/trips/${trip.id}`}>
            {t('vote.done')}
          </Link>
        )}
      </div>

      {(trip.can['vote.close'] || trip.can['vote.reopen']) && (
        <OrganizerPanel trip={trip} proposals={proposals} />
      )}
    </section>
  );
}

function DatesStep({
  trip,
  proposals,
  readOnly,
}: {
  trip: TripDetail;
  proposals: Proposals;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const queryClient = useQueryClient();
  const initial = () => new Set(proposals.filter((p) => p.votedByMe).map((p) => p.id));
  const [chosen, setChosen] = useState(initial);
  const [saved, setSaved] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      for (const proposal of proposals) {
        const yes = chosen.has(proposal.id);
        if (yes !== proposal.votedByMe) await api.setVote(trip.id, proposal.id, yes);
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
      setSaved(true);
    },
  });

  const toggle = (id: string) => {
    setSaved(false);
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <p>{t('vote.datesIntro')}</p>
      <fieldset className="choices" data-tour="vote-dates">
        <legend className="visually-hidden">{t('vote.steps.dates')}</legend>
        {proposals.map((proposal) => (
          <div key={proposal.id} className="choice-row">
            <label className="choice">
              <input
                type="checkbox"
                checked={chosen.has(proposal.id)}
                disabled={readOnly}
                onChange={() => toggle(proposal.id)}
              />
              <span className="choice-text">
                <span className="choice-title">{format.range(proposal.startDate, proposal.endDate)}</span>
                <span className="muted">
                  {t('vote.yesVotes', { count: proposal.yesVotes })} ·{' '}
                  {t('vote.nights', { count: proposal.nights })}
                  {trip.leadingProposalId === proposal.id && proposal.yesVotes > 0 && (
                    <>
                      {' '}
                      · <span aria-hidden="true">★ </span>
                      {t('vote.leading')}
                    </>
                  )}
                </span>
              </span>
            </label>
            {proposal.createdByMe && trip.can['proposal.create'] && proposals.length > 1 && (
              <DeleteProposal
                tripId={trip.id}
                proposalId={proposal.id}
                range={format.range(proposal.startDate, proposal.endDate)}
              />
            )}
          </div>
        ))}
      </fieldset>
      {!readOnly && (
        <>
          <button
            data-tour="vote-save"
            type="button"
            className="primary"
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('vote.saveDates')}
          </button>
          <p
            role="status"
            aria-live="polite"
            className="success"
            data-tour={saved ? 'vote-saved' : undefined}
          >
            {saved ? t('vote.saved') : ''}
          </p>
          {save.isError && <ErrorText error={save.error} />}
        </>
      )}
      {trip.can['proposal.create'] && <AddProposal tripId={trip.id} />}
    </>
  );
}

function DeleteProposal({
  tripId,
  proposalId,
  range,
}: {
  tripId: string;
  proposalId: string;
  range: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.deleteProposal(tripId, proposalId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['trip', tripId] }),
  });
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={t('vote.deleteProposal', { range })}
      disabled={remove.isPending}
      onClick={() => remove.mutate()}
    >
      ✕
    </button>
  );
}

function AddProposal({ tripId }: { tripId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [range, setRange] = useState({ startDate: '', endDate: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const add = useMutation({
    mutationFn: () => api.addProposal(tripId, range),
    onSuccess: async () => {
      setRange({ startDate: '', endDate: '' });
      setErrors({});
      await queryClient.invalidateQueries({ queryKey: ['trip', tripId] });
    },
    onError: (error) => {
      if (error instanceof ApiError) setErrors(errorsByPath(error.issues));
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };
  return (
    <details className="inline-form">
      <summary>{t('vote.suggest')}</summary>
      <form onSubmit={submit} noValidate className="form">
        <div className="row">
          <Field id="new-start" label={t('newTrip.from')} error={errors['startDate']}>
            {(p) => (
              <input
                {...p}
                type="date"
                value={range.startDate}
                onChange={(e) => setRange({ ...range, startDate: e.target.value })}
              />
            )}
          </Field>
          <Field id="new-end" label={t('newTrip.to')}>
            {(p) => (
              <input
                {...p}
                type="date"
                value={range.endDate}
                onChange={(e) => setRange({ ...range, endDate: e.target.value })}
              />
            )}
          </Field>
        </div>
        <button type="submit" className="secondary" disabled={add.isPending}>
          {t('vote.suggestSubmit')}
        </button>
      </form>
    </details>
  );
}

function DurationStep({ proposals }: { proposals: Proposals }) {
  const { t } = useTranslation();
  const nights = [...new Set(proposals.map((p) => p.nights))].sort((a, b) => a - b);
  return (
    <>
      <p>{t('vote.durationIntro')}</p>
      <ul className="plain-list">
        {nights.map((n) => (
          <li key={n}>
            {t('vote.nights', { count: n })} ·{' '}
            {t('vote.proposalCount', { count: proposals.filter((p) => p.nights === n).length })}
          </li>
        ))}
      </ul>
    </>
  );
}

function DestinationStep({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <>
      <p className="big">{trip.destination}</p>
      <p>{t('vote.budget', { amount: format.money(trip.budgetPerPersonCents) })}</p>
      <p className="hint">{t('vote.destinationHint')}</p>
    </>
  );
}

function ActivitiesStep({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const add = useMutation({
    mutationFn: () => api.addActivity(trip.id, text),
    onSuccess: async () => {
      setText('');
      setErrors({});
      await queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
    },
    onError: (error) => {
      if (error instanceof ApiError) setErrors(errorsByPath(error.issues));
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };
  return (
    <>
      <p>{t('vote.activitiesIntro')}</p>
      {trip.activities.length === 0 ? (
        <p className="empty">{t('vote.noActivities')}</p>
      ) : (
        <ul className="plain-list">
          {trip.activities.map((activity, index) => (
            <li key={index}>{activity}</li>
          ))}
        </ul>
      )}
      {trip.can['activity.add'] && (
        <form onSubmit={submit} noValidate className="form inline">
          <Field id="activity" label={t('vote.activityLabel')} error={errors['text']}>
            {(p) => <input {...p} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <button type="submit" className="secondary" disabled={add.isPending}>
            {t('vote.addActivity')}
          </button>
        </form>
      )}
    </>
  );
}

/** Gateway „Sind alle zufrieden?“: Ja = Termin festlegen, Nein = neue Runde (A8). */
function OrganizerPanel({ trip, proposals }: { trip: TripDetail; proposals: Proposals }) {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [proposalId, setProposalId] = useState(trip.leadingProposalId ?? proposals[0]?.id ?? '');
  const [voteEndsAt, setVoteEndsAt] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + REOPEN_DAYS);
    date.setHours(18, 0, 0, 0);
    return toLocalInput(date);
  });
  const [reopenErrors, setReopenErrors] = useState<Record<string, string>>({});

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
  const close = useMutation({
    mutationFn: () => api.closeVote(trip.id, proposalId),
    onSuccess: async () => {
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['trips'] })]);
      void navigate(`/trips/${trip.id}`);
    },
  });
  const reopen = useMutation({
    mutationFn: () => api.reopenVote(trip.id, fromLocalInput(voteEndsAt)),
    onSuccess: async () => {
      setReopenErrors({});
      await refresh();
    },
    onError: (error) => {
      if (error instanceof ApiError) setReopenErrors(errorsByPath(error.issues));
    },
  });

  return (
    <section className="card organizer" data-tour="vote-close-panel" aria-labelledby="organizer-title">
      <h2 id="organizer-title">{t('vote.organizerTitle')}</h2>
      {trip.can['vote.close'] && (
        <>
          <Field id="final-proposal" label={t('vote.chooseFinal')}>
            {(p) => (
              <select {...p} value={proposalId} onChange={(e) => setProposalId(e.target.value)}>
                {proposals.map((proposal) => (
                  <option key={proposal.id} value={proposal.id}>
                    {format.range(proposal.startDate, proposal.endDate)} (
                    {t('vote.yesVotes', { count: proposal.yesVotes })})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <p className="hint">{trip.voteRunning ? t('vote.closeEarlyHint') : t('vote.closeHint')}</p>
          <button
            type="button"
            className="primary"
            data-tour="vote-close"
            disabled={close.isPending || !proposalId}
            onClick={() => close.mutate()}
          >
            {t('vote.close')}
          </button>
          {close.isError && <ErrorText error={close.error} />}
        </>
      )}
      {trip.can['vote.reopen'] && (
        <form
          className="form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            reopen.mutate();
          }}
        >
          <Field id="reopen-until" label={t('vote.reopenUntil')} error={reopenErrors['voteEndsAt']}>
            {(p) => (
              <input
                {...p}
                type="datetime-local"
                value={voteEndsAt}
                onChange={(e) => setVoteEndsAt(e.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="secondary" disabled={reopen.isPending}>
            {t('vote.reopen')}
          </button>
        </form>
      )}
    </section>
  );
}
