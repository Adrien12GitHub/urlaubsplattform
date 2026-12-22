import { useMutation, useQueryClient } from '@tanstack/react-query';
import { minutesBeforeDeparture } from '@urlaub/domain';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api, type TripDetail } from '../api.ts';
import { useFormat } from '../format.ts';
import { ErrorText } from './ErrorText.tsx';

/** Treffpunkt für alle; die Organisation sieht zusätzlich, wer die Nachricht noch nicht gelesen hat (Maske 3) */
export function MeetingPointCard({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const format = useFormat();
  const point = trip.meetingPoint!;
  const readers = point.readers;
  return (
    <>
      <h2>{t('meetingPoint.heading')}</h2>
      <div className="card chosen" data-tour="meeting-point">
        <p>
          <span aria-hidden="true">📍 </span>
          <strong>{point.place}</strong>
        </p>
        <p>
          <span aria-hidden="true">🕑 </span>
          {t('meetingPoint.when', {
            date: trip.departureDate ? format.day(trip.departureDate) : '',
            time: point.time,
          })}
          {trip.chosenOffer &&
            ` · ${t('meetingPoint.beforeDeparture', {
              count: minutesBeforeDeparture(point.time, trip.chosenOffer.departureTime),
            })}`}
        </p>
        {point.message && <p className="problem-text">{point.message}</p>}
        {readers && (
          <>
            <h3 className="small-heading">
              {t('meetingPoint.whoRead', {
                read: readers.filter((r) => r.read).length,
                total: readers.length,
              })}
            </h3>
            <ul className="plain-list">
              {readers.map((reader) => (
                <li key={reader.name}>
                  {reader.name}
                  {reader.isMe && ` (${t('trip.you')})`}:{' '}
                  <span aria-hidden="true">{reader.read ? '✓ ' : '○ '}</span>
                  {t(reader.read ? 'meetingPoint.read' : 'meetingPoint.unread')}
                </li>
              ))}
            </ul>
          </>
        )}
        {trip.can['meetingPoint.set'] && (
          <p>
            <Link to={`/trips/${trip.id}/meeting-point`}>{t('meetingPoint.change')}</Link>
          </p>
        )}
      </div>
    </>
  );
}

/** „Jetzt dran“ rund um Aufgabe 8 und 9: der eine Knopf, der für diese Person als Nächstes zählt */
export function MeetingPointNow({ trip }: { trip: TripDetail }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
  const confirm = useMutation({
    mutationFn: () => api.confirmMeetingPoint(trip.id, trip.meetingPoint!.revision),
    onSettled: reload,
  });
  const depart = useMutation({ mutationFn: () => api.simulateDeparture(trip.id), onSettled: reload });

  if (!trip.meetingPoint) {
    return trip.can['meetingPoint.set'] ? (
      <Link className="primary" to={`/trips/${trip.id}/meeting-point`}>
        {t('meetingPoint.title')}
      </Link>
    ) : (
      <p className="hint">{t('meetingPoint.organizerSetting')}</p>
    );
  }
  return (
    <div data-tour="meeting-now">
      {trip.meetingPoint.readByMe === false && trip.can['meetingPoint.confirm'] ? (
        <button
          type="button"
          className="primary"
          disabled={confirm.isPending}
          onClick={() => confirm.mutate()}
        >
          {t('meetingPoint.confirm')}
        </button>
      ) : (
        <p className="hint" data-tour="meeting-all-set">
          {t('meetingPoint.allSet')}
        </p>
      )}
      {trip.can['departure.simulate'] && (
        <button
          type="button"
          className="secondary"
          data-tour="depart"
          disabled={depart.isPending}
          onClick={() => depart.mutate()}
        >
          {t('meetingPoint.simulateDeparture')}
        </button>
      )}
      {confirm.isError && <ErrorText error={confirm.error} />}
      {depart.isError && <ErrorText error={depart.error} />}
    </div>
  );
}
