import { describe, expect, it } from 'vitest';
import { createDb } from '../src/db.ts';
import { testApp, testDb } from './helpers.ts';

describe('Health-Check', () => {
  it('meldet ok, wenn die Datenbank erreichbar ist', async () => {
    const db = testDb();
    const app = await testApp(db);
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok' });
    await app.close();
    await db.$disconnect();
  });

  it('meldet 503 ohne Details, wenn die Datenbank nicht erreichbar ist', async () => {
    const db = createDb('postgresql://nobody:wrong@127.0.0.1:1/none?connect_timeout=2');
    const app = await testApp(db);
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'error', db: 'unreachable' });
    await app.close();
    await db.$disconnect();
  });

  it('antwortet auf unbekannte API-Pfade mit 404', async () => {
    const db = testDb();
    const app = await testApp(db);
    expect((await app.inject({ method: 'GET', url: '/api/gibt-es-nicht' })).statusCode).toBe(404);
    await app.close();
    await db.$disconnect();
  });
});
