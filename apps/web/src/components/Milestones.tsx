import { TRIP_STATUSES, type TripStatus } from '@urlaub/domain';
import { useTranslation } from 'react-i18next';

/** Vier Meilensteine = Reisestatus. Zustand immer als Text und Symbol, nie nur über Farbe. */
export function Milestones({ status }: { status: TripStatus }) {
  const { t } = useTranslation();
  const current = TRIP_STATUSES.indexOf(status);
  return (
    <ol className="milestones" aria-label={t('trip.milestones')}>
      {TRIP_STATUSES.map((milestone, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'open';
        return (
          <li
            key={milestone}
            className={`milestone ${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="milestone-symbol" aria-hidden="true">
              {state === 'done' ? '✓' : state === 'current' ? '●' : '○'}
            </span>
            <span className="milestone-label">{t(`status.${milestone}`)}</span>
            <span className="visually-hidden">{t(`trip.milestoneState.${state}`)}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function StatusBadge({ status }: { status: TripStatus }) {
  const { t } = useTranslation();
  const symbol = { PLANNING: '✎', PLAN_FIXED: '📅', BOOKED: '✓', ALL_ABOARD: '🚆' }[status];
  return (
    <span className={`badge status-${status}`}>
      <span aria-hidden="true">{symbol} </span>
      {t(`status.${status}`)}
    </span>
  );
}
