import { addDays, todayIso, type IsoDate } from '@urlaub/domain';
import { requireActorByLogin } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { TripService } from '../trips/trip-service.ts';
import { CUSTOMER_PERSONAS } from './personas.ts';

export const SEED_TRIP_TITLE = 'Weekend Hamburg';
const FRIDAY = 5;
const MIN_DAYS_AHEAD = 28;
const VOTE_DAYS = 7;
const WEEK = 7;

/** Erster Freitag frühestens `minDaysAhead` Tage nach `from` (A19: feste Daten aus dem Brief liegen in der Vergangenheit). */
export function firstFridayAhead(from: IsoDate, minDaysAhead: number): IsoDate {
  const start = addDays(from, minDaysAhead);
  const weekday = new Date(`${start}T00:00:00Z`).getUTCDay();
  return addDays(start, (FRIDAY - weekday + WEEK) % WEEK);
}

/**
 * Demo-Szenario „Weekend Hamburg“ bis kurz vor Ende der Abstimmung: Lena organisiert, vier Mitreisende,
 * drei Wochenenden zur Wahl, Paul hat noch nicht abgestimmt. Mehrfach ausführbar: eine vorhandene Seed-Reise
 * wird entfernt und neu angelegt. Läuft über den TripService – gleiche Regeln, gleicher Prozessstart, gleiches AuditLog.
 */
export async function seedWeekendHamburg(db: Db, runner: ProcessRunner, now = new Date()): Promise<string> {
  const lena = await requireActorByLogin(db, 'lena');
  const previous = await db.trip.findMany({
    where: {
      title: SEED_TRIP_TITLE,
      participations: { some: { travelerId: lena.travelerId!, role: 'ORGANIZER' } },
    },
    select: { id: true },
  });
  const previousIds = previous.map((t) => t.id);
  await db.$transaction([
    db.processInstance.deleteMany({ where: { businessKey: { in: previousIds } } }),
    db.trip.deleteMany({ where: { id: { in: previousIds } } }),
  ]);

  return createWeekendHamburg(db, runner, SEED_TRIP_TITLE, now);
}

/** Legt eine weitere Reise in diesem Zustand an, ohne vorhandene anzurühren (auch für die geführte Demo). */
export async function createWeekendHamburg(
  db: Db,
  runner: ProcessRunner,
  title: string,
  now = new Date(),
): Promise<string> {
  const lena = await requireActorByLogin(db, 'lena');
  const service = new TripService({ db, runner, clock: () => now });
  const friday = firstFridayAhead(todayIso(now), MIN_DAYS_AHEAD);
  const weekends = [0, 1, 2].map((n) => ({
    startDate: addDays(friday, n * WEEK),
    endDate: addDays(friday, n * WEEK + 2),
  }));
  const voteEndsAt = new Date(now.getTime() + VOTE_DAYS * 24 * 60 * 60 * 1000);

  const tripId = await service.create(lena, {
    title,
    destination: 'Hamburg',
    proposals: weekends,
    voteEndsAt: voteEndsAt.toISOString(),
    budgetPerPersonCents: 12_000,
    participants: CUSTOMER_PERSONAS.filter((p) => p.login !== 'lena').map(({ name, email, language }) => ({
      name,
      email,
      language,
    })),
  });

  const trip = await service.detail(lena, tripId);
  const [first, second] = trip.proposals ?? [];
  if (!first || !second) throw new Error('Seed: Terminvorschläge fehlen');
  const votes: [login: string, proposalId: string][] = [
    ['lena', first.id],
    ['sofia', first.id],
    ['jonas', first.id],
    ['jonas', second.id],
    ['mia', second.id],
  ];
  for (const [login, proposalId] of votes) {
    await service.setVote(await requireActorByLogin(db, login), tripId, proposalId, true);
  }
  await service.addActivity(await requireActorByLogin(db, 'mia'), tripId, 'Hafenrundfahrt');
  return tripId;
}
