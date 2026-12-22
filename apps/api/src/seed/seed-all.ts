import type { Db } from '../db.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { seedDemoTrips } from './demo-trips.ts';
import { seedPartners } from './partners.ts';
import { seedPersonas } from './personas.ts';
import { seedWeekendHamburg } from './weekend-hamburg.ts';

/** Alle Beispieldaten – mehrfach ausführbar: Seed-Reisen werden ersetzt, selbst angelegte Reisen bleiben. */
export async function seedAll(db: Db, runner: ProcessRunner, now = new Date()): Promise<void> {
  await seedPersonas(db);
  await seedPartners(db);
  await seedWeekendHamburg(db, runner, now);
  await seedDemoTrips(db, runner, now);
}
