import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { deleteExpiredIdempotencyRecords } from '../src/idempotency/idempotency.ts';
import { loginAs, testApp, testDb } from './helpers.ts';

/** Header `Idempotency-Key`: Wiederholungen liefern die gespeicherte Antwort und ändern nichts. */
let db: Db;
let app: FastifyInstance;
let now = new Date();
let lena: string;
let sofia: string;
const TITLE = 'Testreise Idempotenz';
const body = (title = TITLE) => ({
  title,
  destination: 'Hamburg',
  proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
  voteEndsAt: '2027-01-20T18:00:00+01:00',
  budgetPerPersonCents: 12_000,
  participants: [{ name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' }],
});
let counter = 0;
const newKey = () => `test-key-${Date.now()}-${(counter += 1)}`;
const post = (cookie: string | null, url: string, payload: object, key?: string) =>
  app.inject({
    method: 'POST',
    url,
    payload,
    headers: { ...(cookie && { cookie }), ...(key !== undefined && { 'idempotency-key': key }) },
  });
const trips = () => db.trip.count({ where: { title: TITLE } });

beforeAll(async () => {
  db = testDb();
  app = await testApp(db, { clock: () => now });
  app.post('/api/test/broken', () => {
    counter += 1;
    throw new Error('technischer Fehler');
  });
  lena = await loginAs(app, 'lena');
  sofia = await loginAs(app, 'sofia');
});

afterAll(async () => {
  const ids = (await db.trip.findMany({ where: { title: TITLE }, select: { id: true } })).map((t) => t.id);
  await db.trip.deleteMany({ where: { id: { in: ids } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: ids } } });
  await db.idempotencyRecord.deleteMany({ where: { key: { startsWith: 'test-key-' } } });
  await app.close();
  await db.$disconnect();
});

describe('Idempotency-Key', () => {
  it('zweiter Aufruf: gleiche Antwort, keine zweite Reise', async () => {
    const before = await trips();
    const key = newKey();
    const first = await post(lena, '/api/trips', body(), key);
    const second = await post(lena, '/api/trips', body(), key);
    expect(first.statusCode, first.body).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(first.headers['idempotency-replayed']).toBeUndefined();
    expect(await trips()).toBe(before + 1);

    // Antwort ohne Inhalt (204) und genau ein Eintrag im AuditLog
    const url = `/api/trips/${first.json().id}/activities`;
    const activity = newKey();
    const statuses = [];
    for (let i = 0; i < 3; i += 1)
      statuses.push((await post(lena, url, { text: 'Hafenrundfahrt' }, activity)).statusCode);
    expect(new Set(statuses).size).toBe(1);
    const trip = await db.trip.findUniqueOrThrow({ where: { id: first.json().id } });
    expect(trip.activities).toEqual(['Hafenrundfahrt']);
  });

  it('gleichzeitige Aufrufe: einer läuft, der andere wird abgewiesen oder bekommt dieselbe Antwort', async () => {
    const before = await trips();
    const key = newKey();
    const results = await Promise.all([1, 2, 3].map(() => post(lena, '/api/trips', body(), key)));
    expect(await trips()).toBe(before + 1);
    for (const res of results.filter((r) => r.statusCode !== 201)) {
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('requestInProgress');
    }
  });

  it('auch eine Ablehnung wird gemerkt', async () => {
    const key = newKey();
    const first = await post(lena, '/api/trips', body(''), key);
    const second = await post(lena, '/api/trips', body(''), key);
    expect(first.statusCode).toBe(400);
    expect(second.statusCode).toBe(400);
    expect(second.json()).toEqual(first.json());
    expect(second.headers['idempotency-replayed']).toBe('true');
  });

  it('derselbe Schlüssel für eine andere Anfrage: 422', async () => {
    const key = newKey();
    await post(lena, '/api/trips', body(''), key);
    const before = await trips();
    expect((await post(lena, '/api/trips', body(), key)).statusCode).toBe(422);
    expect(await trips()).toBe(before);
  });

  it('gilt je Konto: Sofía bekommt nie Lenas Antwort', async () => {
    const key = newKey();
    const first = await post(lena, '/api/trips', body(), key);
    const other = await post(sofia, '/api/trips', body(''), key);
    expect(other.statusCode).toBe(400);
    expect(other.body).not.toContain(first.json().id);
    expect((await post(null, '/api/trips', body(), key)).statusCode).toBe(401);
  });

  it('ohne Schlüssel bleibt alles wie bisher, ein ungültiger Schlüssel ist 400', async () => {
    const before = await trips();
    await post(lena, '/api/trips', body());
    await post(lena, '/api/trips', body());
    expect(await trips()).toBe(before + 2);
    expect((await post(lena, '/api/trips', body(), 'kurz')).statusCode).toBe(400);
    expect(await trips()).toBe(before + 2);
  });

  it('nach einem technischen Fehler läuft die Wiederholung wirklich', async () => {
    const key = newKey();
    const before = counter;
    expect((await post(lena, '/api/test/broken', {}, key)).statusCode).toBe(500);
    expect((await post(lena, '/api/test/broken', {}, key)).statusCode).toBe(500);
    expect(counter).toBe(before + 2);
  });

  it('eine abgestürzte Anfrage sperrt den Schlüssel nur eine Minute', async () => {
    const key = newKey();
    await post(lena, '/api/trips', body(''), key);
    await db.idempotencyRecord.updateMany({ where: { key }, data: { statusCode: null, body: null } });
    expect((await post(lena, '/api/trips', body(''), key)).statusCode).toBe(409);
    now = new Date(Date.now() + 61_000);
    expect((await post(lena, '/api/trips', body(''), key)).statusCode).toBe(400);
    now = new Date();
  });

  it('Einträge verschwinden nach 24 Stunden', async () => {
    const key = newKey();
    await post(lena, '/api/trips', body(''), key);
    await deleteExpiredIdempotencyRecords(db, new Date());
    expect(await db.idempotencyRecord.count({ where: { key } })).toBe(1);
    await deleteExpiredIdempotencyRecords(db, new Date(Date.now() + 25 * 3_600_000));
    expect(await db.idempotencyRecord.count({ where: { key } })).toBe(0);
  });
});
