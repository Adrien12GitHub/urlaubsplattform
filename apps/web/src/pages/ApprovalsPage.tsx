import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, ApiError, type ApprovalView } from '../api.ts';
import { useFormat } from '../format.ts';

/** Maske 5 „Freigabe“ (Katrin): Freigeben / Ablehnen – gesperrt mit Begründung beim eigenen Antrag */
export function ApprovalsPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const approvals = useQuery({
    queryKey: ['approvals', status],
    queryFn: () => api.approvals(status),
  });

  return (
    <section className="page wide" aria-labelledby="approvals-title">
      <h1 id="approvals-title">{t('approvals.title')}</h1>
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          {t('cases.statusFilter')}
          <select value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'all')}>
            <option value="open">{t('approvals.onlyOpen')}</option>
            <option value="all">{t('cases.all')}</option>
          </select>
        </label>
      </form>
      {approvals.isPending && <p role="status">{t('app.loading')}</p>}
      {approvals.isError && <p role="alert">{t('app.error')}</p>}
      {approvals.data && approvals.data.length === 0 && <p className="empty">{t('approvals.empty')}</p>}
      {approvals.data?.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} />
      ))}
    </section>
  );
}

function ApprovalCard({ approval }: { approval: ApprovalView }) {
  const { t } = useTranslation();
  const format = useFormat();
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (decision: 'GRANTED' | 'REJECTED') => api.decideApproval(approval.id, decision),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['approvals'] }),
  });
  const open = approval.status === 'REQUESTED';
  const blockedId = `approval-${approval.id}-blocked`;

  return (
    <article className="card" aria-labelledby={`approval-${approval.id}`}>
      <h2 id={`approval-${approval.id}`} className="now-title">
        {t('approvals.heading', { destination: approval.trip.destination, number: approval.trip.number })}
      </h2>
      <p className="muted">
        <Link to={`/cases/${approval.caseId}`}>{t('case.title', { number: approval.caseNumber })}</Link> ·{' '}
        {t('approvals.requestedBy', {
          name: approval.requestedByName,
          date: format.dateTime(approval.requestedAt),
        })}
      </p>
      <p>
        <strong>{t('approvals.reason')}:</strong> {approval.reason}
      </p>
      <p>{t('payments.whoPaid', { paid: approval.payments.paid, total: approval.payments.total })}</p>
      <p>
        <strong>{t('cases.status')}:</strong> {t(`approvalStatus.${approval.status}`)}
        {approval.decidedByName && ` · ${t('approvals.decidedBy', { name: approval.decidedByName })}`}
      </p>
      {open && (
        <>
          {!approval.decision.allowed && (
            <p id={blockedId} className="hint" role="note">
              <span aria-hidden="true">🔒 </span>
              {t(`approvals.blocked.${approval.decision.code}`, {
                defaultValue: t('approvals.blocked.other'),
              })}
            </p>
          )}
          <div className="button-row">
            <button
              type="button"
              className="primary"
              disabled={!approval.decision.allowed || decide.isPending}
              aria-describedby={approval.decision.allowed ? undefined : blockedId}
              onClick={() => decide.mutate('GRANTED')}
            >
              {t('approvals.grant')}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={!approval.decision.allowed || decide.isPending}
              aria-describedby={approval.decision.allowed ? undefined : blockedId}
              onClick={() => decide.mutate('REJECTED')}
            >
              {t('approvals.reject')}
            </button>
          </div>
        </>
      )}
      {decide.isError && (
        <p role="alert" className="error">
          {decide.error instanceof ApiError && decide.error.code
            ? t(`errors.${decide.error.code}`)
            : t('app.error')}
        </p>
      )}
    </article>
  );
}
