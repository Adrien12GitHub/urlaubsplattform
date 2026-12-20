import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createDb, type Db } from '../src/db.ts';
import { loadProcessModel, type ProcessModel } from '../src/process/process-model.ts';
import { ProcessRunner } from '../src/process/process-runner.ts';

export const TEST_SECRET = 'test-secret-mindestens-16-zeichen';

export function testDb(): Db {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL fehlt');
  return createDb(url);
}

let model: Promise<ProcessModel> | undefined;

export interface TestAppOptions {
  secureCookies?: boolean;
  clock?: () => Date;
  webDistDir?: string;
}

export async function testApp(db: Db, options: TestAppOptions = {}): Promise<FastifyInstance> {
  model ??= loadProcessModel();
  const processRunner = new ProcessRunner({ db, model: await model });
  return buildApp({
    db,
    sessionSecret: TEST_SECRET,
    secureCookies: options.secureCookies ?? false,
    processRunner,
    webDistDir: options.webDistDir,
    ...(options.clock && { clock: options.clock }),
  });
}

/** Meldet eine Persona an und liefert das Cookie für Folgeanfragen. */
export async function loginAs(app: FastifyInstance, login: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login } });
  if (res.statusCode !== 200) throw new Error(`Login ${login} fehlgeschlagen: ${res.statusCode}`);
  const cookie = res.cookies[0];
  if (!cookie) throw new Error('Kein Cookie gesetzt');
  return `${cookie.name}=${cookie.value}`;
}
