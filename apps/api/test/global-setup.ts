import { execSync } from 'node:child_process';
import path from 'node:path';
import { createDb } from '../src/db.ts';
import { seedPersonas } from '../src/seed/personas.ts';

/**
 * Bereitet die Testdatenbank vor: anlegen (falls nötig), Migrationen anwenden, Personas einspielen.
 * Die Entwicklungsdatenbank wird nie verändert.
 */
export default async function setup(): Promise<void> {
  const adminUrl = requireEnv('DATABASE_URL');
  const testUrl = requireEnv('TEST_DATABASE_URL');
  const testDbName = new URL(testUrl).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(testDbName) || !testDbName.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL muss auf eine Datenbank mit Suffix _test zeigen');
  }

  const admin = createDb(adminUrl);
  try {
    const existing = await admin.$queryRaw<{ datname: string }[]>`
      SELECT datname FROM pg_database WHERE datname = ${testDbName}`;
    // Name ist oben gegen eine Whitelist geprüft; CREATE DATABASE kennt keine Parameter.
    if (existing.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${testDbName}"`);
  } finally {
    await admin.$disconnect();
  }

  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });

  const db = createDb(testUrl);
  try {
    await seedPersonas(db);
  } finally {
    await db.$disconnect();
  }
  process.env['DATABASE_URL'] = testUrl;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} fehlt (siehe .env.example)`);
  return value;
}
