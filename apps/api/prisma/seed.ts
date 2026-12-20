import { createDb } from '../src/db.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { ProcessRunner } from '../src/process/process-runner.ts';
import { seedPersonas } from '../src/seed/personas.ts';
import { seedWeekendHamburg } from '../src/seed/weekend-hamburg.ts';

// Aufruf über `pnpm db:seed` (prisma.config.ts lädt vorher die .env).
const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL fehlt');

const db = createDb(databaseUrl);
try {
  await seedPersonas(db);
  const runner = new ProcessRunner({ db, model: await loadProcessModel() });
  await seedWeekendHamburg(db, runner);
  console.warn('Seed abgeschlossen: Personas und Reise „Weekend Hamburg“ angelegt.');
} finally {
  await db.$disconnect();
}
