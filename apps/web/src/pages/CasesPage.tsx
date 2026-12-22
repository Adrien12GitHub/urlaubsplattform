import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, type CaseRow, type CaseStatus } from '../api.ts';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';

/** Status als Symbol und Text – nie nur Farbe */
export const CASE_SYMBOL: Record<CaseStatus, string> = {
  OPEN: '●',
  RETRYING: '↻',
  WAITING_FOR_PARTNER: '⏳',
  RESOLVED: '✓',
};

export function CaseStatusText({ status }: { status: CaseStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`case-status case-${status.toLowerCase()}`}>
      <span aria-hidden="true">{CASE_SYMBOL[status]} </span>
      {t(`caseStatus.${status}`)}
    </span>
  );
}

/** Maske 4, oberer Teil: offene Fälle mit Suche und Statusfilter (Buchungsmanagement, Leitung, Agent) */
export function CasesPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  usePageTitle(t('cases.title'));
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const cases = useQuery({
    queryKey: ['cases', query.trim(), status],
    queryFn: () => api.cases({ query: query.trim(), status }),
    placeholderData: (previous) => previous,
  });

  return (
    <section className="page wide" aria-labelledby="cases-title">
      <h1 id="cases-title">{t('cases.title')}</h1>
      <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
        <label>
          {t('cases.search')}
          <input
            type="search"
            value={query}
            placeholder={t('cases.searchPlaceholder')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          {t('cases.statusFilter')}
          <select value={status} onChange={(e) => setStatus(e.target.value as 'open' | 'all')}>
            <option value="open">{t('cases.onlyOpen')}</option>
            <option value="all">{t('cases.all')}</option>
          </select>
        </label>
      </form>
      {cases.isPending && <p role="status">{t('app.loading')}</p>}
      {cases.isError && <p role="alert">{t('app.error')}</p>}
      {cases.data && cases.data.length === 0 && <p className="empty">{t('cases.empty')}</p>}
      {cases.data && cases.data.length > 0 && <CaseTable rows={cases.data} />}
    </section>
  );
}

function CaseTable({ rows }: { rows: CaseRow[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="table-scroll" role="region" aria-labelledby="cases-caption" tabIndex={0}>
      <table className="data-table">
        <caption id="cases-caption" className="visually-hidden">
          {t('cases.title')}
        </caption>
        <thead>
          <tr>
            <th scope="col">{t('cases.case')}</th>
            <th scope="col">{t('cases.trip')}</th>
            <th scope="col">{t('cases.problem')}</th>
            <th scope="col">{t('cases.departure')}</th>
            <th scope="col">{t('cases.status')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-tour={`case-${row.trip.id}`}>
              <td>
                <Link to={`/cases/${row.id}`}>#{row.number}</Link>
              </td>
              <td>
                {row.trip.title}
                <br />
                <span className="muted">
                  {row.trip.destination} ({row.trip.participantCount}) · #{row.trip.number}
                </span>
              </td>
              <td>
                <span className="muted">{t(`caseSources.${row.source}`)}</span>
                <br />
                {t('cases.paymentSummary', {
                  paid: row.payments.paid,
                  total: row.payments.total,
                  count: row.payments.declined,
                })}
              </td>
              <td>{row.trip.departureDate ? format.day(row.trip.departureDate) : '–'}</td>
              <td>
                <CaseStatusText status={row.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
