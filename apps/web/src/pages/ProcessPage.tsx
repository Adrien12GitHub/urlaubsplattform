import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api, ApiError, type TripProcess } from '../api.ts';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';

/** Der BPMN-Betrachter ist groß und nur hier nötig – er lädt erst mit dieser Ansicht. */
const BpmnDiagram = lazy(() => import('../components/BpmnDiagram.tsx'));

/** Interne Ansicht „Einzelfall“ (05-masken.md): BPMN mit aktivem Schritt, Verweildauer je Schritt, AuditLog */
export function ProcessPage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const process = useQuery({ queryKey: ['process', tripId], queryFn: () => api.tripProcess(tripId) });
  const model = useQuery({ queryKey: ['process-model'], queryFn: api.processModel, staleTime: Infinity });
  usePageTitle(process.data && `${process.data.trip.title} #${process.data.trip.number}`);

  if (process.isPending) return <p role="status">{t('app.loading')}</p>;
  if (process.isError) {
    const notFound = process.error instanceof ApiError && process.error.status === 404;
    return <p role="alert">{t(notFound ? 'trip.notFound' : 'app.error')}</p>;
  }
  const { trip, currentStep, activeSteps } = process.data;

  return (
    <section className="page wide" aria-labelledby="process-title">
      <Link className="back" to="/">
        ‹ {t('process.back')}
      </Link>
      <h1 id="process-title">
        {trip.title} #{trip.number}
      </h1>
      <p>
        <span className="badge">{t(`status.${trip.status}`)}</span>{' '}
        {currentStep
          ? t('process.activeStep', { step: t(`dashboard.stepNames.${currentStep.key}`) })
          : t('process.finished')}
        {' · '}
        <Link to={`/trips/${trip.id}`}>{t('process.openTrip')}</Link>
      </p>

      {model.isError && <p role="alert">{t('app.error')}</p>}
      {model.data && (
        <Suspense fallback={<p role="status">{t('app.loading')}</p>}>
          <BpmnDiagram
            xml={model.data}
            activeSteps={currentStep ? knownSteps(process.data, activeSteps) : []}
          />
        </Suspense>
      )}

      <Stays stays={process.data.stays} />
      <History entries={process.data.history} />
    </section>
  );
}

/** Nur fachliche Schritte markieren, keine wartenden Timer und Nachrichten */
function knownSteps(process: TripProcess, activeSteps: string[]): string[] {
  const open = new Set(process.stays.filter((s) => s.leftAt === null).map((s) => s.elementId));
  return activeSteps.filter((id) => open.has(id));
}

function Stays({ stays }: { stays: TripProcess['stays'] }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <>
      <h2 id="stays-title">{t('process.stays')}</h2>
      <div className="table-scroll" role="region" aria-labelledby="stays-title" tabIndex={0}>
        <table className="data-table" aria-labelledby="stays-title">
          <thead>
            <tr>
              <th scope="col">{t('dashboard.step')}</th>
              <th scope="col">{t('process.entered')}</th>
              <th scope="col">{t('process.left')}</th>
              <th scope="col">{t('process.duration')}</th>
            </tr>
          </thead>
          <tbody>
            {stays.map((stay, index) => (
              <tr key={index}>
                <td>{t(`dashboard.stepNames.${stay.step}`)}</td>
                <td>{format.dateTime(stay.enteredAt)}</td>
                <td>{stay.leftAt ? format.dateTime(stay.leftAt) : t('process.stillHere')}</td>
                <td>
                  {stay.leftAt ? format.duration(Date.parse(stay.leftAt) - Date.parse(stay.enteredAt)) : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function History({ entries }: { entries: TripProcess['history'] }) {
  const { t } = useTranslation();
  const format = useFormat();
  const change = (entry: TripProcess['history'][number]): string => {
    const { from, to, fromCents, toCents } = entry.details ?? {};
    if (typeof fromCents === 'number' && typeof toCents === 'number') {
      return `${format.money(fromCents)} → ${format.money(toCents)}`;
    }
    if (typeof from !== 'string' || typeof to !== 'string') return '–';
    const names = entry.action.startsWith('payment.') ? 'paymentStatus' : 'status';
    return `${t(`${names}.${from}`)} → ${t(`${names}.${to}`)}`;
  };
  return (
    <>
      <h2 id="audit-title">{t('process.history')}</h2>
      <div
        className="table-scroll"
        data-tour="process-history"
        role="region"
        aria-labelledby="audit-title"
        tabIndex={0}
      >
        <table className="data-table" aria-labelledby="audit-title">
          <thead>
            <tr>
              <th scope="col">{t('process.when')}</th>
              <th scope="col">{t('process.who')}</th>
              <th scope="col">{t('process.what')}</th>
              <th scope="col">{t('process.change')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, index) => (
              <tr key={index}>
                <td>
                  <time dateTime={entry.at}>{format.dateTime(entry.at)}</time>
                </td>
                <td>{entry.actorName}</td>
                <td>{t(`auditActions.${entry.action}`, { defaultValue: entry.action })}</td>
                <td>{change(entry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
