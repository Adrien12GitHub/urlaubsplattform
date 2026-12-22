import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api.ts';
import { StatusBadge } from '../components/Milestones.tsx';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';

/** „Meine Reisen“ – Startseite der Kundenansicht */
export function TripsPage() {
  const { t } = useTranslation();
  const format = useFormat();
  const trips = useQuery({ queryKey: ['trips'], queryFn: api.trips });
  usePageTitle(t('trips.title'));

  return (
    <section className="page" aria-labelledby="trips-title">
      <div className="page-head">
        <h1 id="trips-title">{t('trips.title')}</h1>
        <Link className="primary" to="/trips/new">
          {t('trips.new')}
        </Link>
      </div>
      {trips.isPending && <p role="status">{t('app.loading')}</p>}
      {trips.isError && <p role="alert">{t('app.error')}</p>}
      {trips.data?.length === 0 && <p className="empty">{t('trips.empty')}</p>}
      {trips.data && trips.data.length > 0 && (
        <ul className="card-list">
          {trips.data.map((trip) => (
            <li key={trip.id}>
              <Link className="card trip-card" data-tour={`trip-${trip.id}`} to={`/trips/${trip.id}`}>
                <span className="trip-card-title">{trip.title}</span>
                <span className="muted">
                  {trip.destination} · {t('trips.people', { count: trip.participantCount })}
                  {trip.departureDate &&
                    trip.returnDate &&
                    ` · ${format.range(trip.departureDate, trip.returnDate)}`}
                </span>
                <span className="trip-card-meta">
                  <StatusBadge status={trip.status} />
                  <span className="muted">{t(`roleInTrip.${trip.myRole}`)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
