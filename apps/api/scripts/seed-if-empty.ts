/** Legt beim ersten Veröffentlichen die Beispieldaten an; eine benutzte Datenbank bleibt unberührt (`pnpm build:live`). */
import { createDb } from '../src/db.ts';
import { createProcessRunner } from '../src/process/create-runner.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { requireEnv } from '../src/seed/prepare-database.ts';
import { seedIfEmpty } from '../src/seed/seed-all.ts';

const db = createDb(requireEnv('DATABASE_URL'));
try {
  const seeded = await seedIfEmpty(db, createProcessRunner(db, await loadProcessModel()));
  console.warn(seeded ? 'Beispieldaten angelegt.' : 'Datenbank enthält schon Reisen – nichts geändert.');
} finally {
  await db.$disconnect();
}
