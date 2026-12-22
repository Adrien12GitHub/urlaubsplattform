import { confirmMeetingPointSchema, meetingPointSchema } from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { HttpError } from '../http-error.ts';
import { ProcessStepNotActiveError, type ProcessRunner } from '../process/process-runner.ts';
import { actorRef, TripAccess } from '../trips/trip-access.ts';
import { closeDeparture, TASK_MEET, TASK_SET_MEETING_POINT } from './departure.ts';
import { departureOf } from './departure-time.ts';

export const SEND_MEETING_POINT = 'sendMeetingPoint';

/**
 * Aufgabe 8 „Treffpunkt und Uhrzeit festlegen“ (Maske 3). Beim ersten Mal schließt das Absenden die Aufgabe ab, und
 * die Sendeaufgabe im BPMN verschickt die Nachricht. Bis zur Abfahrt lässt sich der Treffpunkt ändern (Rechte-Matrix,
 * „Reise gebucht“); dann geht die neue Fassung an alle, und „gelesen“ beginnt von vorn.
 */
export class MeetingPointService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #clock: () => Date;
  readonly #access: TripAccess;

  constructor(options: { db: Db; runner: ProcessRunner; clock?: () => Date }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#clock = options.clock ?? (() => new Date());
    this.#access = new TripAccess(options.db, this.#clock);
  }

  async set(actor: RequestActor, tripId: string, body: unknown): Promise<void> {
    const access = await this.#access.authorize(actor, tripId, 'meetingPoint.set');
    const now = this.#clock();
    const trip = await this.#db.trip.findUniqueOrThrow({
      where: { id: tripId },
      include: { offers: { where: { chosenAt: { not: null } }, take: 1 } },
    });
    const departure = departureOf(trip);
    if (!departure) throw new HttpError(409, 'Die Reise hat noch keinen Zug');
    const input = meetingPointSchema(departure, now).parse(body);
    const revision = trip.meetingPointRevision + 1;

    const save = async (tx: Prisma.TransactionClient) => {
      const { count } = await tx.trip.updateMany({
        where: { id: tripId, status: 'BOOKED', meetingPointRevision: trip.meetingPointRevision },
        data: {
          meetingPlace: input.place,
          meetingTime: input.time,
          meetingMessage: input.message || null,
          meetingReminderMinutes: input.reminderMinutes,
          meetingPointSentAt: now,
          meetingPointRevision: revision,
        },
      });
      if (count === 0) throw new HttpError(409, 'Der Treffpunkt wurde gleichzeitig geändert', 'conflict');
      // Wer die Nachricht schreibt, kennt sie; alle anderen müssen diese Fassung erst lesen.
      await tx.participation.updateMany({ where: { tripId }, data: { meetingPointRead: false } });
      await tx.participation.update({
        where: { id: access.myParticipationId! },
        data: { meetingPointRead: true },
      });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: 'ORGANIZER',
        action: revision === 1 ? 'meetingPoint.sent' : 'meetingPoint.changed',
        entityType: 'Trip',
        entityId: tripId,
        details: { place: input.place, time: input.time },
      });
    };

    const instance = await this.#db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    if (instance.activeSteps.includes(TASK_SET_MEETING_POINT)) {
      // Den Auftrag „an alle senden“ legt die Sendeaufgabe des Prozesses an.
      await this.#runner.trigger(
        tripId,
        { kind: 'task', elementId: TASK_SET_MEETING_POINT },
        { expectedVersion: instance.version, inTransaction: save },
      );
    } else if (instance.activeSteps.includes(TASK_MEET)) {
      await this.#db.$transaction(async (tx) => {
        await save(tx);
        await tx.outboxMessage.create({
          data: {
            tripId,
            type: SEND_MEETING_POINT,
            payload: { revision },
            idempotencyKey: `${tripId}:${SEND_MEETING_POINT}:${revision}`,
          },
        });
      });
    } else {
      throw new ProcessStepNotActiveError();
    }
  }

  /** „Gelesen“ für die eigene Teilnahme; ein zweites Mal ändert nichts. */
  async confirm(actor: RequestActor, tripId: string, body: unknown): Promise<void> {
    const access = await this.#access.authorize(actor, tripId, 'meetingPoint.confirm');
    const { revision } = confirmMeetingPointSchema.parse(body);
    await this.#db.$transaction(async (tx) => {
      const { count } = await tx.participation.updateMany({
        where: {
          id: access.myParticipationId!,
          meetingPointRead: false,
          trip: { meetingPointRevision: revision },
        },
        data: { meetingPointRead: true },
      });
      if (count === 0) {
        const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId } });
        if (trip.meetingPointRevision !== revision)
          throw new HttpError(409, 'Der Treffpunkt hat sich geändert', 'meetingPointChanged');
        return;
      }
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: access.myRole!,
        action: 'meetingPoint.read',
        entityType: 'Participation',
        entityId: access.myParticipationId!,
      });
    });
  }

  /** Nur Demo-Modus (A10): nicht auf die echte Abfahrtszeit warten */
  async simulateDeparture(actor: RequestActor, tripId: string): Promise<void> {
    await this.#access.authorize(actor, tripId, 'departure.simulate');
    const closed = await closeDeparture({ db: this.#db, runner: this.#runner, tripId });
    if (!closed) throw new ProcessStepNotActiveError();
  }
}
