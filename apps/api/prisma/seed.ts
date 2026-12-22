import { createDb } from '../src/db.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { createProcessRunner } from '../src/process/create-runner.ts';
import { seedAll } from '../src/seed/seed-all.ts';

// Aufruf über `pnpm db:seed` (prisma.config.ts lädt vorher die .env).
const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL fehlt');

const db = createDb(databaseUrl);
try {
  await seedAll(db, createProcessRunner(db, await loadProcessModel()));
  console.warn(
    'Seed abgeschlossen: Personas, Partner und Reise „Weekend Hamburg“ und Vergleichsreisen angelegt.',
  );
} finally {
  await db.$disconnect();
}
