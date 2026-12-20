import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createDb, type Db } from '../src/db.ts';

export const TEST_SECRET = 'test-secret-mindestens-16-zeichen';

export function testDb(): Db {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL fehlt');
  return createDb(url);
}

export async function testApp(db: Db, secureCookies = false): Promise<FastifyInstance> {
  return buildApp({ db, sessionSecret: TEST_SECRET, secureCookies });
}

/** Meldet eine Persona an und liefert das Cookie für Folgeanfragen. */
export async function loginAs(app: FastifyInstance, login: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login } });
  if (res.statusCode !== 200) throw new Error(`Login ${login} fehlgeschlagen: ${res.statusCode}`);
  const cookie = res.cookies[0];
  if (!cookie) throw new Error('Kein Cookie gesetzt');
  return `${cookie.name}=${cookie.value}`;
}
