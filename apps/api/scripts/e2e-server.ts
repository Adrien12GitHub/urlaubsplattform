/**
 * Startet die API samt gebautem Frontend für die Playwright-Tests – gegen eine eigene Datenbank `<test>_e2e`,
 * damit E2E-Läufe weder Entwicklungs- noch Integrationstestdaten berühren. Aufruf: `pnpm --filter @urlaub/api e2e:server`.
 */
import { createDb } from '../src/db.ts';
import { loadProcessModel } from '../src/process/process-model.ts';
import { ProcessRunner } from '../src/process/process-runner.ts';
import { prepareDisposableDatabase, requireEnv } from '../src/seed/prepare-database.ts';
import { seedPersonas } from '../src/seed/personas.ts';
import { seedWeekendHamburg } from '../src/seed/weekend-hamburg.ts';

export const E2E_PORT = '3100';

const e2eUrl = new URL(requireEnv('TEST_DATABASE_URL'));
e2eUrl.pathname = e2eUrl.pathname.replace(/_test$/, '_e2e');
await prepareDisposableDatabase(requireEnv('DATABASE_URL'), e2eUrl.toString());

const db = createDb(e2eUrl.toString());
try {
  await seedPersonas(db);
  await seedWeekendHamburg(db, new ProcessRunner({ db, model: await loadProcessModel() }));
} finally {
  await db.$disconnect();
}

process.env['DATABASE_URL'] = e2eUrl.toString();
process.env['PORT'] = process.env['E2E_PORT'] ?? E2E_PORT;
await import('../src/server.ts');
