import { useQuery } from '@tanstack/react-query';
import {
  DASHBOARD_RANGES,
  DASHBOARD_STEPS,
  DEFAULT_DASHBOARD_RANGE,
  type ProcessStepKey,
  type StepStatistic,
} from '@urlaub/domain';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api, type Dashboard, type OpenException } from '../api.ts';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';
import { CaseStatusText } from './CasesPage.tsx';

/** Verweildauern wachsen auch ohne Ereignis; „Stand“ bleibt so höchstens eine Minute alt. */
const REFRESH_MS = 60_000;

/** Dashboard der Prozessverantwortung (docs/06-dashboard.md): „Wo hakt es gerade – und warum?“ */
export function DashboardPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const [params, setParams] = useSearchParams();
  const days = DASHBOARD_RANGES.find((d) => String(d) === params.get('days')) ?? DEFAULT_DASHBOARD_RANGE;
  const step = DASHBOARD_STEPS.find((s) => s === params.get('step')) ?? null;
  const dashboard = useQuery({
    queryKey: ['dashboard', days],
    queryFn: () => api.dashboard(days),
    refetchInterval: REFRESH_MS,
    placeholderData: (previous) => previous,
  });
  usePageTitle(t('dashboard.title'));
  const setParam = (key: string, value: string | null) =>
    setParams(
      (previous) => {
        if (value === null) previous.delete(key);
        else previous.set(key, value);
        return previous;
      },
      { replace: true },
    );

  return (
    <section className="page wide" aria-labelledby="dashboard-title">
      <div className="page-head">
        <h1 id="dashboard-title">{t('dashboard.title')}</h1>
        {dashboard.data && (
          <span className="muted">{t('dashboard.asOf', { time: format.time(dashboard.data.asOf) })}</span>
        )}
      </div>
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          {t('dashboard.range')}
          <select value={days} onChange={(e) => setParam('days', e.target.value)}>
            {DASHBOARD_RANGES.map((d) => (
              <option key={d} value={d}>
                {t('dashboard.lastDays', { count: d })}
              </option>
            ))}
          </select>
        </label>
      </form>
      {dashboard.isPending && <p role="status">{t('app.loading')}</p>}
      {dashboard.isError && <p role="alert">{t('app.error')}</p>}
      {dashboard.data && (
        <>
          <div className="kpi-row">
            <PaymentTile payments={dashboard.data.payments} />
            <ConfirmationTile confirmation={dashboard.data.confirmation} />
          </div>
          <Steps
            rows={dashboard.data.steps}
            selected={step}
            onSelect={(next) => setParam('step', next === step ? null : next)}
          />
          {step && <TripsInStep step={step} />}
          <Exceptions items={dashboard.data.exceptions} />
        </>
      )}
    </section>
  );
}

function PaymentTile({ payments }: { payments: Dashboard['payments'] }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <section className="card kpi" aria-labelledby="kpi-payments">
      <h2 id="kpi-payments">{t('dashboard.paymentSuccess')}</h2>
      <p className="kpi-value">{payments.rate === null ? '–' : format.percent(payments.rate)}</p>
      <TargetNote
        missed={payments.belowTarget}
        target={format.percent(payments.target)}
        missedText={t('dashboard.belowTarget')}
      />
      <p className="hint">
        {t('dashboard.attempts', { succeeded: payments.succeeded, count: payments.total })}
      </p>
      {payments.byMethod.length > 0 && (
        <ul className="kpi-details">
          {payments.byMethod.map((m) => (
            <li key={m.method}>
              {t(`paymentMethods.${m.method}`)}: {m.rate === null ? '–' : format.percent(m.rate)} (
              {m.succeeded}/{m.total})
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ConfirmationTile({ confirmation }: { confirmation: Dashboard['confirmation'] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const duration = (ms: number | null) => (ms === null ? '–' : format.duration(ms));
  return (
    <section className="card kpi" aria-labelledby="kpi-confirmation">
      <h2 id="kpi-confirmation">{t('dashboard.confirmation')}</h2>
      <p className="kpi-value">{duration(confirmation.medianMs)}</p>
      <TargetNote
        missed={confirmation.overTarget}
        target={format.duration(confirmation.targetMs)}
        missedText={t('dashboard.overTarget')}
      />
      <p className="hint">{t('dashboard.confirmationHint')}</p>
      <ul className="kpi-details">
        <li>{t('dashboard.average', { value: duration(confirmation.averageMs) })}</li>
        <li>{t('dashboard.booked', { count: confirmation.booked })}</li>
        <li>{t('dashboard.inProgress', { count: confirmation.inProgress })}</li>
      </ul>
    </section>
  );
}

/** Ziel erreicht oder verfehlt – Symbol und Text, nie nur Farbe */
function TargetNote(props: { missed: boolean | null; target: string; missedText: string }) {
  const { t } = useTranslation();
  const target = t('dashboard.target', { value: props.target });
  if (props.missed === null) return <p className="muted">{target}</p>;
  return (
    <p className={props.missed ? 'error' : 'on-target'}>
      <span aria-hidden="true">{props.missed ? '▲' : '✓'}</span> {target} ·{' '}
      {props.missed ? props.missedText : t('dashboard.onTarget')}
    </p>
  );
}

interface StepsProps {
  rows: StepStatistic[];
  selected: ProcessStepKey | null;
  onSelect: (step: ProcessStepKey) => void;
}

/** KPI 1 als Tabelle mit Balken: Jeder Wert steht als Text daneben, das Diagramm braucht keine Legende. */
function Steps({ rows, selected, onSelect }: StepsProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const longest = Math.max(1, ...rows.map((r) => r.averageMs ?? 0));
  return (
    <>
      <h2 id="steps-title">{t('dashboard.steps')}</h2>
      <p className="hint">{t('dashboard.stepsHint')}</p>
      <div className="table-scroll" role="region" aria-labelledby="steps-title" tabIndex={0}>
        <table className="data-table steps-table" aria-labelledby="steps-title">
          <thead>
            <tr>
              <th scope="col">{t('dashboard.step')}</th>
              <th scope="col">{t('dashboard.tripsNow')}</th>
              <th scope="col" className="bar-column">
                {t('dashboard.averageStay')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.step}
                className={row.bottleneck ? 'bottleneck' : undefined}
                data-tour={`step-${row.step}`}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="link-button"
                    aria-expanded={selected === row.step}
                    onClick={() => onSelect(row.step)}
                  >
                    {t(`dashboard.stepNames.${row.step}`)}
                  </button>
                </th>
                <td>{row.trips}</td>
                <td className="bar-column">
                  <button
                    type="button"
                    className="bar-cell"
                    tabIndex={-1}
                    aria-hidden="true"
                    onClick={() => onSelect(row.step)}
                  >
                    <span className="bar" style={{ width: `${((row.averageMs ?? 0) / longest) * 100}%` }} />
                  </button>
                  <span className="bar-value">
                    {row.averageMs === null ? '–' : format.duration(row.averageMs)}
                    {row.bottleneck && (
                      <strong className="error">
                        {' '}
                        <span aria-hidden="true">⚠</span> {t('dashboard.bottleneck')}
                      </strong>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function TripsInStep({ step }: { step: ProcessStepKey }) {
  const { t } = useTranslation();
  const format = useFormat();
  const trips = useQuery({ queryKey: ['dashboard', 'step', step], queryFn: () => api.tripsInStep(step) });
  return (
    <section className="card" aria-labelledby="step-trips-title">
      <h2 id="step-trips-title" className="small-heading">
        {t('dashboard.tripsInStep', { step: t(`dashboard.stepNames.${step}`) })}
      </h2>
      {trips.isPending && <p role="status">{t('app.loading')}</p>}
      {trips.isError && <p role="alert">{t('app.error')}</p>}
      {trips.data?.length === 0 && <p className="muted">{t('dashboard.noTrips')}</p>}
      <ul className="plain-list">
        {trips.data?.map((trip) => (
          <li key={trip.id} data-tour={`step-trip-${trip.id}`}>
            <Link to={`/trips/${trip.id}/process`}>
              {trip.title} #{trip.number}
            </Link>{' '}
            · {t('dashboard.since', { date: format.dateTime(trip.since) })}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Exceptions({ items }: { items: OpenException[] }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <>
      <h2 id="exceptions-title">{t('dashboard.exceptions', { count: items.length })}</h2>
      {items.length === 0 ? (
        <p className="empty">{t('dashboard.noExceptions')}</p>
      ) : (
        <div className="table-scroll" role="region" aria-labelledby="exceptions-title" tabIndex={0}>
          <table className="data-table" aria-labelledby="exceptions-title">
            <thead>
              <tr>
                <th scope="col">{t('dashboard.kind')}</th>
                <th scope="col">{t('cases.trip')}</th>
                <th scope="col">{t('cases.departure')}</th>
                <th scope="col">{t('cases.status')}</th>
                <th scope="col">{t('dashboard.action')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={`${item.kind}-${item.id}`}>
                  <td>
                    {item.kind === 'approval' ? t('dashboard.approval') : t(`caseSources.${item.source}`)}
                    <br />
                    <span className="muted">{t('case.title', { number: item.caseNumber })}</span>
                  </td>
                  <td>
                    {item.trip.title}
                    <br />
                    <span className="muted">
                      {item.trip.destination} · #{item.trip.number}
                    </span>
                  </td>
                  <td>{item.trip.departureDate ? format.day(item.trip.departureDate) : '–'}</td>
                  <td>
                    {item.kind === 'approval' ? (
                      <span className="case-status case-open">{t('approvalStatus.REQUESTED')}</span>
                    ) : (
                      <CaseStatusText status={item.status} />
                    )}
                  </td>
                  <td>
                    <Link
                      to={item.kind === 'approval' ? '/approvals' : `/cases/${item.id}`}
                      aria-label={t(item.kind === 'approval' ? 'dashboard.decideFor' : 'dashboard.viewFor', {
                        trip: item.trip.title,
                      })}
                    >
                      {t(item.kind === 'approval' ? 'dashboard.decide' : 'dashboard.view')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
