import {
  CONFIRMATION_TARGET_MS,
  PAYMENT_SUCCESS_TARGET,
  confirmationTime,
  decideProcess,
  paymentSuccess,
  rangeStart,
  stepKeyOf,
  stepStatistics,
  type CaseSource,
  type CaseStatus,
  type ConfirmationFacts,
  type ConfirmationTime,
  type CurrentStep,
  type DashboardRange,
  type PaymentSuccess,
  type ProcessStepKey,
  type StepStatistic,
  type StepStay,
  type TripStatus,
  currentStep,
} from '@urlaub/domain';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { assertAllowed } from '../trips/trip-access.ts';

interface TripRef {
  id: string;
  number: number;
  title: string;
  destination: string;
  departureDate: string | null;
}

export type OpenException =
  | { kind: 'approval'; id: string; caseNumber: number; since: string; trip: TripRef }
  | {
      kind: 'case';
      id: string;
      caseNumber: number;
      status: CaseStatus;
      source: CaseSource;
      since: string;
      trip: TripRef;
    };

export interface DashboardView {
  /** „Stand: hh:mm“ */
  asOf: string;
  days: DashboardRange;
  steps: StepStatistic[];
  payments: PaymentSuccess & { target: number };
  confirmation: ConfirmationTime & { targetMs: number };
  exceptions: OpenException[];
}

export type TripInStep = TripRef & { since: string };

/** Einzelfall: Prozessstand und vollständiger Verlauf einer Reise */
export interface TripProcessView {
  trip: TripRef & { status: TripStatus };
  activeSteps: string[];
  currentStep: CurrentStep | null;
  stays: { elementId: string; step: ProcessStepKey; enteredAt: string; leftAt: string | null }[];
  history: { at: string; actorName: string; actorRole: string; action: string; details: unknown }[];
}

/** Service-Aufgaben 6, 7 und „Buchungen bestätigen“ laufen über die Outbox – dort steht, wie lange der Partner braucht. */
const BOOKING_JOBS = ['reserveAccommodation', 'reserveTrainTickets', 'confirmBookings'];

const TRIP_REF = { id: true, number: true, title: true, destination: true, departureDate: true } as const;

export class DashboardService {
  readonly #db: Db;
  readonly #clock: () => Date;

  constructor(options: { db: Db; clock?: () => Date }) {
    this.#db = options.db;
    this.#clock = options.clock ?? (() => new Date());
  }

  async view(actor: RequestActor, days: DashboardRange): Promise<DashboardView> {
    assertAllowed(decideProcess('dashboard.read', actor));
    const now = this.#clock();
    const from = rangeStart(now, days);
    const [stays, attempts, confirmations, exceptions] = await Promise.all([
      this.#stays(from),
      this.#db.paymentAttempt.findMany({
        where: { createdAt: { gte: from } },
        select: { method: true, succeeded: true, createdAt: true },
      }),
      this.#confirmations(from),
      this.#exceptions(),
    ]);
    return {
      asOf: now.toISOString(),
      days,
      steps: stepStatistics(stays, from, now),
      payments: {
        ...paymentSuccess(
          attempts.map((a) => ({ method: a.method, succeeded: a.succeeded, at: a.createdAt })),
          from,
          now,
        ),
        target: PAYMENT_SUCCESS_TARGET,
      },
      confirmation: { ...confirmationTime(confirmations, from, now), targetMs: CONFIRMATION_TARGET_MS },
      exceptions,
    };
  }

  /** Klick auf einen Balken: Reisen, die jetzt in diesem Schritt stehen – die am längsten wartende zuerst */
  async tripsInStep(actor: RequestActor, step: ProcessStepKey): Promise<TripInStep[]> {
    assertAllowed(decideProcess('dashboard.read', actor));
    const since = new Map<string, Date>();
    for (const stay of await this.#openStays()) {
      if (stay.step !== step) continue;
      const known = since.get(stay.tripId);
      if (!known || stay.enteredAt < known) since.set(stay.tripId, stay.enteredAt);
    }
    const trips = await this.#db.trip.findMany({
      where: { id: { in: [...since.keys()] } },
      select: TRIP_REF,
    });
    return trips
      .map((trip) => ({ ...toRef(trip), since: since.get(trip.id)!.toISOString() }))
      .sort((a, b) => a.since.localeCompare(b.since));
  }

  async tripProcess(actor: RequestActor, tripId: string): Promise<TripProcessView> {
    assertAllowed(decideProcess('process.read', actor));
    const [trip, instance] = await Promise.all([
      this.#db.trip.findUnique({
        where: { id: tripId },
        select: { ...TRIP_REF, status: true, auditEntries: { orderBy: { createdAt: 'desc' } } },
      }),
      this.#db.processInstance.findUnique({
        where: { businessKey: tripId },
        select: { activeSteps: true, stepLog: { orderBy: { enteredAt: 'asc' } } },
      }),
    ]);
    if (!trip) throw new HttpError(404, 'Reise nicht gefunden');
    const activeSteps = instance?.activeSteps ?? [];
    return {
      trip: { ...toRef(trip), status: trip.status },
      activeSteps,
      currentStep: currentStep(activeSteps),
      stays: (instance?.stepLog ?? []).flatMap((s) => {
        const step = stepKeyOf(s.elementId);
        if (!step) return [];
        return [
          {
            elementId: s.elementId,
            step,
            enteredAt: s.enteredAt.toISOString(),
            leftAt: s.leftAt?.toISOString() ?? null,
          },
        ];
      }),
      history: trip.auditEntries.map((e) => ({
        at: e.createdAt.toISOString(),
        actorName: e.actorName,
        actorRole: e.actorRole,
        action: e.action,
        details: e.details,
      })),
    };
  }

  async #stays(from: Date): Promise<StepStay[]> {
    const [open, log, jobs] = await Promise.all([
      this.#openStays(),
      this.#db.processStepLog.findMany({
        where: { leftAt: { gte: from } },
        select: {
          elementId: true,
          enteredAt: true,
          leftAt: true,
          instance: { select: { businessKey: true } },
        },
      }),
      this.#db.outboxMessage.findMany({
        where: { type: { in: BOOKING_JOBS }, status: 'SENT', sentAt: { gte: from }, tripId: { not: null } },
        select: { tripId: true, createdAt: true, sentAt: true },
      }),
    ]);
    return [
      ...open,
      ...log.flatMap((s) => toStay(s.instance.businessKey, s.elementId, s.enteredAt, s.leftAt)),
      ...jobs.map((j) => ({
        tripId: j.tripId!,
        step: 'booking' as const,
        enteredAt: j.createdAt,
        leftAt: j.sentAt,
      })),
    ];
  }

  async #openStays(): Promise<StepStay[]> {
    const [log, jobs] = await Promise.all([
      this.#db.processStepLog.findMany({
        where: { leftAt: null },
        select: { elementId: true, enteredAt: true, instance: { select: { businessKey: true } } },
      }),
      this.#db.outboxMessage.findMany({
        where: { type: { in: BOOKING_JOBS }, status: 'WAITING', tripId: { not: null } },
        select: { tripId: true, createdAt: true },
      }),
    ]);
    return [
      ...log.flatMap((s) => toStay(s.instance.businessKey, s.elementId, s.enteredAt, null)),
      ...jobs.map((j) => ({
        tripId: j.tripId!,
        step: 'booking' as const,
        enteredAt: j.createdAt,
        leftAt: null,
      })),
    ];
  }

  /** Start: Angebot gewählt; Ende: Meilenstein „Reise gebucht“ – beides aus dem AuditLog. */
  async #confirmations(from: Date): Promise<ConfirmationFacts[]> {
    const booked = { action: 'trip.statusChanged', details: { path: ['to'], equals: 'BOOKED' } };
    const trips = await this.#db.trip.findMany({
      where: {
        AND: [
          { auditEntries: { some: { action: 'offer.chosen' } } },
          {
            OR: [
              { auditEntries: { none: booked } },
              { auditEntries: { some: { ...booked, createdAt: { gte: from } } } },
            ],
          },
        ],
      },
      select: {
        auditEntries: {
          where: { OR: [{ action: 'offer.chosen' }, booked] },
          orderBy: { createdAt: 'asc' },
          select: { action: true, createdAt: true },
        },
      },
    });
    return trips.map(({ auditEntries }) => ({
      chosenAt: auditEntries.find((e) => e.action === 'offer.chosen')!.createdAt,
      bookedAt: auditEntries.find((e) => e.action === 'trip.statusChanged')?.createdAt ?? null,
    }));
  }

  /** Offene Fälle und Freigaben, früheste Abreise zuerst – ohne Zahlungsdetails, Problemtext und Notizen */
  async #exceptions(): Promise<OpenException[]> {
    const [approvals, cases] = await Promise.all([
      this.#db.approval.findMany({
        where: { status: 'REQUESTED' },
        select: {
          id: true,
          requestedAt: true,
          supportCase: { select: { number: true } },
          trip: { select: TRIP_REF },
        },
      }),
      this.#db.supportCase.findMany({
        where: { status: { not: 'RESOLVED' } },
        select: {
          id: true,
          number: true,
          status: true,
          source: true,
          createdAt: true,
          trip: { select: TRIP_REF },
        },
      }),
    ]);
    const all: OpenException[] = [
      ...approvals.map((a) => ({
        kind: 'approval' as const,
        id: a.id,
        caseNumber: a.supportCase.number,
        since: a.requestedAt.toISOString(),
        trip: toRef(a.trip),
      })),
      ...cases.map((c) => ({
        kind: 'case' as const,
        id: c.id,
        caseNumber: c.number,
        status: c.status,
        source: c.source,
        since: c.createdAt.toISOString(),
        trip: toRef(c.trip),
      })),
    ];
    const LAST = '9999';
    return all.sort((a, b) => (a.trip.departureDate ?? LAST).localeCompare(b.trip.departureDate ?? LAST));
  }
}

function toStay(tripId: string, elementId: string, enteredAt: Date, leftAt: Date | null): StepStay[] {
  const step = stepKeyOf(elementId);
  return step ? [{ tripId, step, enteredAt, leftAt }] : [];
}

function toRef(trip: {
  id: string;
  number: number;
  title: string;
  destination: string;
  departureDate: Date | null;
}): TripRef {
  return {
    id: trip.id,
    number: trip.number,
    title: trip.title,
    destination: trip.destination,
    departureDate: trip.departureDate?.toISOString().slice(0, 10) ?? null,
  };
}
