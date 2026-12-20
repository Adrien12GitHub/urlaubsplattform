import { createDb } from '../src/db.ts';
import { prepareDisposableDatabase, requireEnv } from '../src/seed/prepare-database.ts';
import { seedPartners } from '../src/seed/partners.ts';
import { seedPersonas } from '../src/seed/personas.ts';

/** Bereitet die Testdatenbank vor: anlegen (falls nötig), Migrationen anwenden, Personas einspielen. */
export default async function setup(): Promise<void> {
  const testUrl = requireEnv('TEST_DATABASE_URL');
  await prepareDisposableDatabase(requireEnv('DATABASE_URL'), testUrl);

  const db = createDb(testUrl);
  try {
    await seedPersonas(db);
    await seedPartners(db);
  } finally {
    await db.$disconnect();
  }
  process.env['DATABASE_URL'] = testUrl;
}
