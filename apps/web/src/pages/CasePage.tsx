import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MIN_REASON_LENGTH } from '@urlaub/domain';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api, ApiError, type CaseDetail } from '../api.ts';
import { Field } from '../components/Field.tsx';
import { useFormat } from '../format.ts';
import { CaseStatusText } from './CasesPage.tsx';

/** Solange Aufgabe 10 offen ist, kann eine Zahlung jederzeit eintreffen (Echtzeit per SSE: Scheibe 7). */
const POLL_MS = 3_000;

function errorText(t: (key: string) => string, error: unknown): string {
  return error instanceof ApiError && error.code ? t(`errors.${error.code}`) : t('app.error');
}

/** Maske 4, unterer Teil: Fallansicht mit Zahlungsstand, Buchungen, Sprache, internen Notizen und Verlauf */
export function CasePage() {
  const { caseId = '' } = useParams();
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: ['case', caseId],
    queryFn: () => api.supportCase(caseId),
    refetchInterval: (query) => (query.state.data?.status !== 'RESOLVED' ? POLL_MS : false),
  });

  if (detail.isPending) return <p role="status">{t('app.loading')}</p>;
  if (detail.isError) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <section className="page">
        <p role="alert">{t(notFound ? 'case.notFound' : 'app.error')}</p>
        <Link to="/cases">{t('cases.title')}</Link>
      </section>
    );
  }
  return <CaseView detail={detail.data} />;
}

function CaseView({ detail }: { detail: CaseDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const declined = detail.paymentList.filter((p) => p.status === 'DECLINED');

  return (
    <section className="page wide" aria-labelledby="case-title">
      <Link className="back" to="/cases">
        ‹ {t('cases.title')}
      </Link>
      <h1 id="case-title">
        {t('case.title', { number: detail.number })} · {detail.trip.destination}
      </h1>
      <p className="muted">
        {t('trips.people', { count: detail.trip.participantCount })}
        {detail.trip.departureDate &&
          ` · ${t('case.departure', { date: format.day(detail.trip.departureDate) })}`}
        {detail.currentStep && ` · ${t('case.step', { step: t(`steps.${detail.currentStep.key}`) })}`}
        {' · '}
        <Link to={`/trips/${detail.trip.id}`}>
          {detail.trip.title} #{detail.trip.number}
        </Link>
      </p>
      <p>
        <CaseStatusText status={detail.status} /> · {t(`caseSources.${detail.source}`)} ·{' '}
        {format.dateTime(detail.createdAt)}
      </p>

      <div className="card">
        <h2 className="small-heading">{t('case.problem')}</h2>
        <p className="problem-text">{detail.problem}</p>
        {detail.reportedBy && (
          <p>
            {t('case.reportedBy', { name: detail.reportedBy.name })} ·{' '}
            {t('case.language', { language: t(`languages.${detail.reportedBy.language}`) })}
          </p>
        )}
      </div>

      <h2>{t('payments.title')}</h2>
      <div className="card">
        <p>
          <strong>
            {t('payments.whoPaid', {
              paid: detail.payments.paid,
              total: detail.payments.total,
            })}
          </strong>
        </p>
        <ul className="plain-list">
          {detail.paymentList.map((payment) => (
            <li key={payment.id}>
              {payment.name}: {t(`paymentStatus.${payment.status}`)}
              {payment.method && ` (${t(`paymentMethods.${payment.method}`)})`} ·{' '}
              {format.money(payment.amountCents)} · {payment.language.toUpperCase()}
            </li>
          ))}
        </ul>
      </div>

      {detail.bookings.length > 0 && (
        <>
          <h2>{t('bookings.title')}</h2>
          <ul className="plain-list">
            {detail.bookings.map((booking) => (
              <li key={booking.kind}>
                {t(`bookings.kind.${booking.kind}`)} ({booking.partnerName}):{' '}
                {t(`bookings.status.${booking.status}`)}
                {booking.status === 'RESERVED' &&
                  booking.reservedUntil &&
                  ` · ${t('bookings.until', { date: format.dateTime(booking.reservedUntil) })}`}
              </li>
            ))}
          </ul>
        </>
      )}

      {detail.status !== 'RESOLVED' && <CaseActions detail={detail} declined={declined} />}

      <h2>{t('case.approvals')}</h2>
      {detail.approvals.length === 0 ? (
        <p className="empty">{t('case.noApprovals')}</p>
      ) : (
        <ul className="plain-list">
          {detail.approvals.map((approval) => (
            <li key={approval.id}>
              {t(`approvalStatus.${approval.status}`)} · {approval.requestedByName} ·{' '}
              {format.dateTime(approval.requestedAt)} – „{approval.reason}“
              {approval.decidedByName && ` · ${t('approvals.decidedBy', { name: approval.decidedByName })}`}
            </li>
          ))}
        </ul>
      )}

      <Notes detail={detail} />

      <h2>{t('case.history')}</h2>
      <ul className="history">
        {detail.history.map((entry, index) => (
          <li key={index}>
            <time dateTime={entry.at}>{format.dateTime(entry.at)}</time> {entry.actorName}:{' '}
            {t(`auditActions.${entry.action}`, { defaultValue: entry.action })}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ein Hauptknopf je Fall: Vorschlag des Agenten übernehmen, sonst bei abgelehnter Zahlung „Zahlungslink neu senden“, sonst „Freigabe beantragen“ */
function CaseActions({ detail, declined }: { detail: CaseDetail; declined: CaseDetail['paymentList'] }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['case', detail.id] });

  const resend = useMutation({
    mutationFn: (input: { paymentId: string; withoutCard: boolean }) =>
      api.resendLink(detail.id, input.paymentId, input.withoutCard),
    onSuccess: async () => {
      setMessage(t('case.linkSent'));
      await refresh();
    },
  });
  const accept = useMutation({
    mutationFn: (suggestionId: string) => api.acceptSuggestion(detail.id, suggestionId),
    onSuccess: () => setMessage(t('case.linkSent')),
    onSettled: refresh,
  });
  const resolve = useMutation({
    mutationFn: () => api.resolveCase(detail.id),
    onSuccess: refresh,
  });

  return (
    <>
      <h2>{t('case.actions')}</h2>
      <div className="card action-bar">
        {detail.suggestions.map((suggestion) => (
          <div key={suggestion.id} className="suggestion">
            <p>
              <span aria-hidden="true">🤖 </span>
              <strong>{t('case.suggestion')}:</strong>{' '}
              {t('case.resendLink', {
                name: suggestion.name,
                language: suggestion.language.toUpperCase(),
              })}
            </p>
            {detail.can.acceptSuggestion && (
              <button
                type="button"
                className="primary"
                disabled={accept.isPending}
                aria-label={t('case.acceptSuggestionFor', { name: suggestion.name })}
                onClick={() => accept.mutate(suggestion.id)}
              >
                {t('case.acceptSuggestion')}
              </button>
            )}
          </div>
        ))}
        {detail.can.resendLink &&
          declined.map((payment) => (
            <div key={payment.id} className="button-row">
              <button
                type="button"
                className={detail.suggestions.length > 0 ? 'secondary' : 'primary'}
                disabled={resend.isPending}
                onClick={() => resend.mutate({ paymentId: payment.id, withoutCard: false })}
              >
                {t('case.resendLink', { name: payment.name, language: payment.language.toUpperCase() })}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={resend.isPending}
                onClick={() => resend.mutate({ paymentId: payment.id, withoutCard: true })}
              >
                {t('case.otherMethod')}
              </button>
            </div>
          ))}
        {detail.can.requestApproval && <RequestApproval caseId={detail.id} primary={declined.length === 0} />}
        {detail.can.resolve && !detail.awaitingResolution && (
          <button
            type="button"
            className="secondary"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate()}
          >
            {t('case.resolve')}
          </button>
        )}
        {detail.awaitingResolution && <p className="hint">{t('case.task10Hint')}</p>}
        {message && <p role="status">{message}</p>}
        {(resend.isError || resolve.isError || accept.isError) && (
          <p role="alert" className="error">
            {errorText(t, resend.error ?? resolve.error ?? accept.error)}
          </p>
        )}
      </div>
    </>
  );
}

function RequestApproval({ caseId, primary }: { caseId: string; primary: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  const request = useMutation({
    mutationFn: () => api.requestApproval(caseId, reason),
    onSuccess: async () => {
      setReason('');
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: ['case', caseId] });
    },
    onError: (err) => {
      setError(err instanceof ApiError ? (err.issues[0]?.message ?? err.code ?? 'unknown') : 'unknown');
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    request.mutate();
  };
  return (
    <details className="inline-form" open={primary}>
      <summary>{t('case.requestApproval')}</summary>
      <form onSubmit={submit} noValidate className="form">
        <Field
          id="approval-reason"
          label={t('case.reason')}
          hint={t('case.reasonHint', { count: MIN_REASON_LENGTH })}
          error={error}
        >
          {(p) => <textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        <button type="submit" className={primary ? 'primary' : 'secondary'} disabled={request.isPending}>
          {t('case.requestApprovalSubmit')}
        </button>
      </form>
    </details>
  );
}

/** Interne Notizen – nur Backoffice, nur anhängen */
function Notes({ detail }: { detail: CaseDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const add = useMutation({
    mutationFn: () => api.addNote(detail.id, text),
    onSuccess: async () => {
      setText('');
      setError(undefined);
      await queryClient.invalidateQueries({ queryKey: ['case', detail.id] });
    },
    onError: (err) =>
      setError(err instanceof ApiError ? (err.issues[0]?.message ?? err.code ?? 'unknown') : 'unknown'),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate();
  };

  return (
    <>
      <h2>{t('case.notes')}</h2>
      {detail.can.note && (
        <form onSubmit={submit} noValidate className="form">
          <Field id="case-note" label={t('case.newNote')} hint={t('case.notesInternal')} error={error}>
            {(p) => <textarea {...p} rows={2} value={text} onChange={(e) => setText(e.target.value)} />}
          </Field>
          <button type="submit" className="secondary" disabled={add.isPending}>
            {t('case.addNote')}
          </button>
        </form>
      )}
      {detail.notes.length === 0 ? (
        <p className="empty">{t('case.noNotes')}</p>
      ) : (
        <ul className="plain-list notes">
          {detail.notes.map((note, index) => (
            <li key={index}>
              <span className="muted">
                {format.dateTime(note.at)} · {note.authorName}
              </span>
              <br />
              {note.text}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
