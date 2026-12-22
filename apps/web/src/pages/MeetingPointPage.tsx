import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_REMINDER,
  meetingTimeIssue,
  minutesBeforeDeparture,
  REMINDER_MINUTES,
  suggestMeetingTime,
} from '@urlaub/domain';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../api-error.ts';
import { api, type Offer, type TripDetail } from '../api.ts';
import { ErrorText } from '../components/ErrorText.tsx';
import { errorsByPath, Field } from '../components/Field.tsx';
import { useFormat } from '../format.ts';
import { usePageTitle } from '../page.ts';
import { useTrip } from './TripPage.tsx';

const NO_REMINDER = 'none';

/** Maske 3 „Treffpunkt festlegen“ (Aufgabe 8, Organisator/in) – erst ab „Reise gebucht“ erreichbar */
export function MeetingPointPage() {
  const { tripId = '' } = useParams();
  const { t } = useTranslation();
  const trip = useTrip(tripId);
  usePageTitle(t('meetingPoint.title'));

  if (trip.isPending) return <p role="status">{t('app.loading')}</p>;
  if (trip.isError || !trip.data.can['meetingPoint.set'] || !trip.data.chosenOffer) {
    return (
      <section className="page">
        <p role="alert">{t(trip.isError ? 'trip.notFound' : 'meetingPoint.notNow')}</p>
        <Link to={trip.isError ? '/' : `/trips/${tripId}`}>
          {trip.isError ? t('trips.title') : trip.data.title}
        </Link>
      </section>
    );
  }
  return (
    <MeetingPointForm
      trip={trip.data}
      train={trip.data.chosenOffer}
      departureDate={trip.data.departureDate!}
    />
  );
}

interface FormProps {
  trip: TripDetail;
  train: Offer;
  departureDate: string;
}

function MeetingPointForm({ trip, train, departureDate }: FormProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [input, setInput] = useState(() => ({
    place: trip.meetingPoint?.place ?? train.fromStation,
    time: trip.meetingPoint?.time ?? suggestMeetingTime(train.departureTime),
    message: trip.meetingPoint?.message ?? '',
    reminderMinutes: trip.meetingPoint ? trip.meetingPoint.reminderMinutes : DEFAULT_REMINDER,
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const departure = { date: departureDate, time: train.departureTime };
  // Wie in der Maske vorgesehen: Eine Treffzeit nach der Abfahrt fällt sofort auf und sperrt den Knopf.
  const timeIssue = meetingTimeIssue(input.time, departure, new Date());

  const send = useMutation({
    mutationFn: () => api.setMeetingPoint(trip.id, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['trip', trip.id] });
      void navigate(`/trips/${trip.id}`);
    },
    onError: (error) => {
      if (!(error instanceof ApiError) || error.issues.length === 0) return;
      setErrors(errorsByPath(error.issues));
      setTimeout(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    },
  });
  const change = (next: Partial<typeof input>) => {
    setErrors({});
    setInput({ ...input, ...next });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send.mutate();
  };

  return (
    <section className="page" aria-labelledby="meeting-title">
      <Link className="back" to={`/trips/${trip.id}`}>
        ‹ {trip.title}
      </Link>
      <h1 id="meeting-title">{t('meetingPoint.title')}</h1>
      <p className="card">
        <span aria-hidden="true">🚆 </span>
        {format.day(departureDate)} ·{' '}
        {t('offers.train', {
          train: train.train,
          from: train.fromStation,
          departure: train.departureTime,
          to: train.toStation,
          arrival: train.arrivalTime,
          platform: train.platform,
        })}
      </p>
      <form ref={formRef} className="form" data-tour="meeting-form" noValidate onSubmit={submit}>
        <Field
          id="meeting-place"
          label={t('meetingPoint.place')}
          hint={t('meetingPoint.placeHint')}
          error={errors['place']}
        >
          {(p) => (
            <input {...p} value={input.place} onChange={(e) => change({ place: e.target.value })} required />
          )}
        </Field>
        <Field
          id="meeting-time"
          label={t('meetingPoint.time')}
          error={timeIssue ?? errors['time']}
          {...(!timeIssue && {
            hint: t('meetingPoint.beforeDeparture', {
              count: minutesBeforeDeparture(input.time, train.departureTime),
            }),
          })}
        >
          {(p) => (
            <input
              {...p}
              type="time"
              value={input.time}
              onChange={(e) => change({ time: e.target.value })}
              required
            />
          )}
        </Field>
        <Field
          id="meeting-message"
          label={t('meetingPoint.message')}
          hint={t('meetingPoint.messageHint')}
          error={errors['message']}
        >
          {(p) => (
            <textarea
              {...p}
              rows={3}
              value={input.message}
              onChange={(e) => change({ message: e.target.value })}
            />
          )}
        </Field>
        <Field id="meeting-reminder" label={t('meetingPoint.reminder')} error={errors['reminderMinutes']}>
          {(p) => (
            <select
              {...p}
              value={input.reminderMinutes ?? NO_REMINDER}
              onChange={(e) =>
                change({ reminderMinutes: e.target.value === NO_REMINDER ? null : Number(e.target.value) })
              }
            >
              <option value={NO_REMINDER}>{t('meetingPoint.reminders.none')}</option>
              {REMINDER_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {t(`meetingPoint.reminders.${minutes}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <p className="hint">
          {t(trip.meetingPoint ? 'meetingPoint.resendHint' : 'meetingPoint.sendHint', {
            count: trip.participantCount,
          })}
        </p>
        {send.isError && Object.keys(errors).length === 0 && <ErrorText error={send.error} />}
        <button type="submit" className="primary" disabled={send.isPending || timeIssue !== null}>
          {t('meetingPoint.submit')}
        </button>
      </form>
    </section>
  );
}
