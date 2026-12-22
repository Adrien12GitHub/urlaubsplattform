import { zonedDateTime } from '@urlaub/domain';
import type { Db } from '../db.ts';
import type { Mailer } from '../notifications/mailer.ts';
import { meetingPointMail } from '../notifications/templates.ts';
import type { OutboxHandler } from '../outbox/outbox.ts';
import { departureOf } from './departure-time.ts';
import { SEND_MEETING_POINT } from './meeting-point-service.ts';

const MEETING_POINT_MAIL = 'meetingPointMail';
const MEETING_POINT_REMINDER = 'meetingPointReminder';

const CHOSEN_OFFER = { where: { chosenAt: { not: null } }, take: 1 } as const;

/**
 * Sendeaufgabe „Treffpunkt an alle senden“: eine Nachricht je Person, jeweils in ihrer Sprache (A11), und auf Wunsch
 * eine Erinnerung vorher. Jede Nachricht ist ein eigener Auftrag – scheitert eine, werden die anderen nicht doppelt
 * verschickt. Aufträge zu einer überholten Fassung oder nach der Abfahrt verfallen.
 */
export function createMeetingPointHandlers(options: {
  db: Db;
  mailer: Mailer;
  publicUrl: string;
}): Record<string, OutboxHandler> {
  const { db, mailer } = options;
  const publicUrl = options.publicUrl.replace(/\/$/, '');

  const sendMeetingPoint: OutboxHandler = async (job) => {
    if (!job.tripId) throw new Error('Auftrag ohne Reise');
    const trip = await db.trip.findUniqueOrThrow({
      where: { id: job.tripId },
      include: { offers: CHOSEN_OFFER, participations: { select: { id: true } } },
    });
    const departure = departureOf(trip);
    if (trip.status !== 'BOOKED' || !trip.meetingPointSentAt || !trip.meetingTime || !departure) return;

    const revision = trip.meetingPointRevision;
    const messages = (type: string, nextAttemptAt?: Date) =>
      trip.participations.map((p) => ({
        tripId: trip.id,
        type,
        payload: { participationId: p.id, revision },
        idempotencyKey: `${type}:${p.id}:${revision}`,
        ...(nextAttemptAt && { nextAttemptAt }),
      }));
    const jobs = messages(MEETING_POINT_MAIL);
    if (trip.meetingReminderMinutes !== null) {
      const meetAt = zonedDateTime(departure.date, trip.meetingTime);
      const remindAt = new Date(meetAt.getTime() - trip.meetingReminderMinutes * 60_000);
      // Liegt der Zeitpunkt schon vor dem Versand, wäre die Erinnerung nur eine doppelte Nachricht.
      if (remindAt > trip.meetingPointSentAt) jobs.push(...messages(MEETING_POINT_REMINDER, remindAt));
    }
    await db.outboxMessage.createMany({ data: jobs, skipDuplicates: true });
  };

  const sendMail =
    (reminder: boolean): OutboxHandler =>
    async (job) => {
      const { participationId, revision } = job.payload as { participationId: string; revision: number };
      const participation = await db.participation.findUnique({
        where: { id: participationId },
        include: { traveler: true, trip: { include: { offers: CHOSEN_OFFER } } },
      });
      const trip = participation?.trip;
      const offer = trip?.offers[0];
      if (!trip?.departureDate || !trip.meetingPlace || !trip.meetingTime || !offer) return;
      if (trip.status !== 'BOOKED' || trip.meetingPointRevision !== revision) return;

      const mail = meetingPointMail({
        language: participation!.traveler.language,
        name: participation!.traveler.name,
        tripTitle: trip.title,
        date: trip.departureDate,
        place: trip.meetingPlace,
        time: trip.meetingTime,
        message: trip.meetingMessage,
        train: offer.train,
        fromStation: offer.fromStation,
        toStation: offer.toStation,
        departureTime: offer.departureTime,
        platform: offer.platform,
        url: `${publicUrl}/trips/${trip.id}`,
        reminder,
      });
      await mailer.send({ to: participation!.traveler.email, ...mail });
    };

  return {
    [SEND_MEETING_POINT]: sendMeetingPoint,
    [MEETING_POINT_MAIL]: sendMail(false),
    [MEETING_POINT_REMINDER]: sendMail(true),
  };
}
