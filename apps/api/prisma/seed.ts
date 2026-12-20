import { createDb } from '../src/db.ts';
import { seedPersonas } from '../src/seed/personas.ts';

// Aufruf über `pnpm db:seed` (prisma.config.ts lädt vorher die .env).
const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL fehlt');

const db = createDb(databaseUrl);
try {
  await seedPersonas(db);
  console.warn('Seed abgeschlossen: Personas angelegt.');
} finally {
  await db.$disconnect();
}
