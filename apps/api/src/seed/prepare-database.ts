import { execSync } from 'node:child_process';
import path from 'node:path';
import { createDb } from '../db.ts';

const API_DIR = path.resolve(import.meta.dirname, '../..');

/**
 * Legt eine Wegwerf-Datenbank (Test/E2E) an, falls nötig, und wendet alle Migrationen an.
 * Nur Namen mit Suffix _test oder _e2e – die Entwicklungsdatenbank wird nie angefasst.
 */
export async function prepareDisposableDatabase(adminUrl: string, targetUrl: string): Promise<void> {
  const name = new URL(targetUrl).pathname.slice(1);
  if (!/^[a-z0-9_]+_(test|e2e)$/.test(name)) {
    throw new Error('Nur Datenbanken mit Suffix _test oder _e2e werden automatisch vorbereitet');
  }

  const admin = createDb(adminUrl);
  try {
    const existing = await admin.$queryRaw<{ datname: string }[]>`
      SELECT datname FROM pg_database WHERE datname = ${name}`;
    // Name ist oben gegen eine Whitelist geprüft; CREATE DATABASE kennt keine Parameter.
    if (existing.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.$disconnect();
  }

  execSync('pnpm exec prisma migrate deploy', {
    cwd: API_DIR,
    env: { ...process.env, DATABASE_URL: targetUrl },
    stdio: 'pipe',
  });
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} fehlt (siehe .env.example)`);
  return value;
}
