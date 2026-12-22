import { createDb } from '../src/db.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { createProcessRunner } from '../src/process/create-runner.ts';
import { seedPartners } from '../src/seed/partners.ts';
import { seedPersonas } from '../src/seed/personas.ts';
import { seedDemoTrips } from '../src/seed/demo-trips.ts';
import { seedWeekendHamburg } from '../src/seed/weekend-hamburg.ts';

// Aufruf über `pnpm db:seed` (prisma.config.ts lädt vorher die .env).
const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL fehlt');

const db = createDb(databaseUrl);
try {
  await seedPersonas(db);
  await seedPartners(db);
  const runner = createProcessRunner(db, await loadProcessModel());
  await seedWeekendHamburg(db, runner);
  await seedDemoTrips(db, runner);
  console.warn(
    'Seed abgeschlossen: Personas, Partner und Reise „Weekend Hamburg“ und Vergleichsreisen angelegt.',
  );
} finally {
  await db.$disconnect();
}
