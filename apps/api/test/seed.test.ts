import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { ProcessRunner } from '../src/process/process-runner.ts';
import { firstFridayAhead, SEED_TRIP_TITLE, seedWeekendHamburg } from '../src/seed/weekend-hamburg.ts';
import { testDb } from './helpers.ts';

let db: Db;
let runner: ProcessRunner;
const NOW = new Date('2026-12-20T10:00:00Z');

beforeAll(async () => {
  db = testDb();
  runner = new ProcessRunner({ db, model: await loadProcessModel() });
});

afterAll(async () => {
  const trips = await db.trip.findMany({ where: { title: SEED_TRIP_TITLE }, select: { id: true } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: trips.map((t) => t.id) } } });
  await db.trip.deleteMany({ where: { title: SEED_TRIP_TITLE } });
  await db.$disconnect();
});

describe('firstFridayAhead (A19)', () => {
  it('liefert den ersten Freitag mindestens n Tage voraus', () => {
    expect(firstFridayAhead('2026-12-20', 28)).toBe('2027-01-22'); // So + 28 = So 17.1. → Fr 22.1.
    expect(firstFridayAhead('2026-12-18', 28)).toBe('2027-01-15'); // Fr + 28 = Fr
  });
});

describe('Seed „Weekend Hamburg“', () => {
  it('steht kurz vor Ende der Abstimmung und ist mehrfach ausführbar', async () => {
    await seedWeekendHamburg(db, runner, NOW);
    const tripId = await seedWeekendHamburg(db, runner, NOW);

    const trips = await db.trip.findMany({ where: { title: SEED_TRIP_TITLE } });
    expect(trips).toHaveLength(1);

    const trip = await db.trip.findUniqueOrThrow({
      where: { id: tripId },
      include: {
        participations: true,
        proposals: { include: { votes: true }, orderBy: { startDate: 'asc' } },
      },
    });
    expect(trip.status).toBe('PLANNING');
    expect(trip.participations).toHaveLength(5);
    expect(trip.proposals.map((p) => p.votes.length)).toEqual([3, 2, 0]);
    expect(trip.proposals[0]!.startDate.toISOString().slice(0, 10)).toBe('2027-01-22');
    expect(trip.activities).toEqual(['Hafenrundfahrt']);

    const instance = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(instance.activeSteps).toEqual(['Task_1_ReisedatumAuswaehlen']);
  });
});
