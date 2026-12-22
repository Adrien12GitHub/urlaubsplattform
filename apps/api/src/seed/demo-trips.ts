import { addDays, todayIso, type PaymentMethod, type TripStatus } from '@urlaub/domain';
import { requireActorByLogin } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { TripService } from '../trips/trip-service.ts';
import { firstFridayAhead } from './weekend-hamburg.ts';

/**
 * Vergleichsdaten für das Dashboard: abgeschlossene Reisen einer zweiten Gruppe („Wien“ …) und eine laufende
 * („Gardasee“). Die Gruppe hat keinen Login, damit die Reiselisten der Personas übersichtlich bleiben.
 */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ORGANIZER_LOGIN = 'nina';

interface PastTrip {
  title: string;
  destination: string;
  /** Reise gebucht vor … Tagen */
  bookedDaysAgo: number;
  /** Verweildauer je Schritt in Stunden */
  hours: { vote: number; compareOffers: number; payment: number; resolveCase?: number };
  attempts: [method: PaymentMethod, succeeded: boolean][];
}

const PAID_BY_CARD: [PaymentMethod, boolean] = ['CARD', true];
const PAID_BY_PAYPAL: [PaymentMethod, boolean] = ['PAYPAL', true];
const CARD_DECLINED: [PaymentMethod, boolean] = ['CARD', false];

/** Nach jedem Fehlversuch folgt ein erfolgreicher Versuch derselben Person. */
const PAST_TRIPS: readonly PastTrip[] = [
  {
    title: 'Wien im Advent',
    destination: 'Wien',
    bookedDaysAgo: 4,
    hours: { vote: 20, compareOffers: 5, payment: 31, resolveCase: 22 },
    attempts: [PAID_BY_CARD, CARD_DECLINED, PAID_BY_PAYPAL, PAID_BY_CARD],
  },
  {
    title: 'Dresden mit der WG',
    destination: 'Dresden',
    bookedDaysAgo: 9,
    hours: { vote: 26, compareOffers: 8, payment: 40 },
    attempts: [PAID_BY_CARD, PAID_BY_CARD, PAID_BY_PAYPAL],
  },
  {
    title: 'Prag',
    destination: 'Prag',
    bookedDaysAgo: 16,
    hours: { vote: 15, compareOffers: 3, payment: 28 },
    attempts: [PAID_BY_CARD, ['TRANSFER', true], PAID_BY_CARD],
  },
  {
    title: 'Köln Karneval-Planung',
    destination: 'Köln',
    bookedDaysAgo: 24,
    hours: { vote: 30, compareOffers: 12, payment: 36 },
    attempts: [PAID_BY_PAYPAL, PAID_BY_CARD, PAID_BY_CARD],
  },
  {
    title: 'Ostsee im Herbst',
    destination: 'Rostock',
    bookedDaysAgo: 55,
    hours: { vote: 44, compareOffers: 10, payment: 44, resolveCase: 30 },
    attempts: [CARD_DECLINED, PAID_BY_PAYPAL, CARD_DECLINED, PAID_BY_CARD, PAID_BY_CARD],
  },
];

export async function seedDemoTrips(db: Db, runner: ProcessRunner, now = new Date()): Promise<void> {
  const travelers = await seedGroup(db);
  const organizerId = travelers[0]!;
  const previous = await db.trip.findMany({
    where: { participations: { some: { travelerId: organizerId, role: 'ORGANIZER' } } },
    select: { id: true },
  });
  const ids = previous.map((t) => t.id);
  await db.$transaction([
    db.processInstance.deleteMany({ where: { businessKey: { in: ids } } }),
    db.trip.deleteMany({ where: { id: { in: ids } } }),
  ]);
  for (const past of PAST_TRIPS) await db.$transaction((tx) => createPastTrip(tx, past, travelers, now));
  await seedGardasee(db, runner, now);
}

async function seedGroup(db: Db): Promise<string[]> {
  const people = [
    { name: 'Nina Vogt', email: 'nina.vogt@example.org' },
    { name: 'Emre Yılmaz', email: 'emre.yilmaz@example.org' },
    { name: 'Clara Roth', email: 'clara.roth@example.org' },
  ];
  const ids: string[] = [];
  for (const person of people) {
    const { id } = await db.traveler.upsert({
      where: { email: person.email },
      update: { name: person.name },
      create: person,
    });
    ids.push(id);
  }
  const account = { displayName: 'Nina Vogt', travelerId: ids[0]!, canLogin: false };
  await db.userAccount.upsert({
    where: { login: ORGANIZER_LOGIN },
    update: account,
    create: { login: ORGANIZER_LOGIN, ...account },
  });
  return ids;
}

async function createPastTrip(
  tx: Prisma.TransactionClient,
  past: PastTrip,
  travelerIds: readonly string[],
  now: Date,
): Promise<void> {
  const { hours } = past;
  const bookedAt = now.getTime() - past.bookedDaysAgo * DAY;
  const caseFrom = bookedAt - (hours.resolveCase ?? 0) * HOUR;
  const chosenAt = caseFrom - hours.payment * HOUR;
  const planFixedAt = chosenAt - hours.compareOffers * HOUR;
  const createdAt = planFixedAt - hours.vote * HOUR;
  const meetingPointAt = bookedAt + 6 * HOUR;
  const departedAt = bookedAt + 2 * DAY;
  const at = (time: number) => new Date(time);
  const day = (time: number) => new Date(`${todayIso(at(time))}T00:00:00Z`);

  const trip = await tx.trip.create({
    data: {
      id: crypto.randomUUID(),
      title: past.title,
      destination: past.destination,
      status: 'ALL_ABOARD',
      budgetPerPersonCents: 15_000,
      voteEndsAt: at(planFixedAt),
      createdAt: at(createdAt),
      departureDate: day(departedAt),
      returnDate: day(departedAt + 2 * DAY),
      participations: {
        create: travelerIds.map((travelerId, i) => ({
          travelerId,
          role: i === 0 ? ('ORGANIZER' as const) : ('TRAVELER' as const),
        })),
      },
    },
  });

  const stays: [elementId: string, from: number, to: number][] = [
    ['Task_1_ReisedatumAuswaehlen', createdAt, planFixedAt],
    ['Task_5_AngeboteVergleichen', planFixedAt, chosenAt],
    ['Sub_ZahlungAbwickeln', chosenAt, caseFrom],
    ...(hours.resolveCase
      ? [['Task_10_FehlgeschlageneBuchungKlaeren', caseFrom, bookedAt] as [string, number, number]]
      : []),
    ['Task_8_TreffpunktFestlegen', bookedAt, meetingPointAt],
    ['Task_9_AmBahnhofTreffen', meetingPointAt, departedAt],
  ];
  await tx.processInstance.create({
    data: {
      businessKey: trip.id,
      engineState: {},
      activeSteps: [],
      completed: true,
      stepLog: {
        create: stays.map(([elementId, from, to]) => ({ elementId, enteredAt: at(from), leftAt: at(to) })),
      },
    },
  });

  let person = 0;
  for (const [index, travelerId] of travelerIds.entries()) {
    const attempts: PastTrip['attempts'] = [];
    while (past.attempts[person]) {
      const attempt = past.attempts[person]!;
      person += 1;
      attempts.push(attempt);
      if (attempt[1]) break;
    }
    const paidAt = caseFrom - (index + 1) * HOUR;
    await tx.payment.create({
      data: {
        tripId: trip.id,
        travelerId,
        amountCents: 11_500,
        status: 'PAID',
        method: attempts.at(-1)?.[0] ?? 'CARD',
        paidAt: at(paidAt),
        attempts: {
          create: attempts.map(([method, succeeded], i) => ({
            method,
            succeeded,
            createdAt: at(paidAt - (attempts.length - 1 - i) * HOUR),
          })),
        },
      },
    });
  }

  const status = (time: number, from: TripStatus, to: TripStatus) => ({
    ...PLATFORM,
    action: 'trip.statusChanged',
    details: { from, to },
    createdAt: at(time),
  });
  const organizer = { actorName: 'Nina Vogt', actorRole: 'ORGANIZER' };
  const entries = [
    { ...organizer, action: 'trip.created', createdAt: at(createdAt) },
    { ...organizer, action: 'vote.closed', createdAt: at(planFixedAt) },
    status(planFixedAt, 'PLANNING', 'PLAN_FIXED'),
    { ...organizer, action: 'offer.chosen', createdAt: at(chosenAt) },
    status(bookedAt, 'PLAN_FIXED', 'BOOKED'),
    status(departedAt, 'BOOKED', 'ALL_ABOARD'),
  ];
  await tx.auditLogEntry.createMany({
    data: entries.map((entry) => ({ ...entry, tripId: trip.id, entityType: 'Trip', entityId: trip.id })),
  });
}

const PLATFORM = { actorName: 'Plattform', actorRole: 'PLATFORM' };

/** Läuft wirklich in der Engine: Reiseplan steht, Nina vergleicht seit gestern Angebote. */
async function seedGardasee(db: Db, runner: ProcessRunner, now: Date): Promise<void> {
  const nina = await requireActorByLogin(db, ORGANIZER_LOGIN);
  const service = new TripService({ db, runner, clock: () => now });
  const friday = firstFridayAhead(todayIso(now), 42);
  const tripId = await service.create(nina, {
    title: 'Gardasee',
    destination: 'Gardasee',
    proposals: [{ startDate: friday, endDate: addDays(friday, 2) }],
    voteEndsAt: new Date(now.getTime() + DAY).toISOString(),
    budgetPerPersonCents: 25_000,
    participants: [{ name: 'Emre Yılmaz', email: 'emre.yilmaz@example.org', language: 'de' }],
  });
  const { proposals } = await service.detail(nina, tripId);
  await service.closeVote(nina, tripId, proposals![0]!.id);
  await backdateGardasee(db, tripId, now);
}

/** Die Engine lief eben in Sekunden durch; für glaubwürdige Verweildauern rücken die Zeitpunkte in die Vergangenheit. */
async function backdateGardasee(db: Db, tripId: string, now: Date): Promise<void> {
  const createdAt = new Date(now.getTime() - 50 * HOUR);
  const planFixedAt = new Date(now.getTime() - 26 * HOUR);
  const instance = { businessKey: tripId };
  await db.$transaction([
    db.processStepLog.updateMany({
      where: { instance, leftAt: { not: null } },
      data: { enteredAt: createdAt, leftAt: planFixedAt },
    }),
    db.processStepLog.updateMany({ where: { instance, leftAt: null }, data: { enteredAt: planFixedAt } }),
    db.trip.update({ where: { id: tripId }, data: { createdAt } }),
    db.auditLogEntry.updateMany({ where: { tripId }, data: { createdAt: planFixedAt } }),
    db.auditLogEntry.updateMany({ where: { tripId, action: 'trip.created' }, data: { createdAt } }),
  ]);
}
