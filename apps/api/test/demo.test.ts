import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { MockPartnerGateway } from '../src/partners/partner-gateway.ts';
import { TOUR_TRIP_TITLE } from '../src/demo/demo-service.ts';
import { seedIfEmpty } from '../src/seed/seed-all.ts';
import { loginAs, testApp, testDb, testOutboxWorker, testRunner } from './helpers.ts';

const db = testDb();
let app: FastifyInstance;

const post = (url: string, cookie?: string) =>
  app.inject({ method: 'POST', url, ...(cookie && { headers: { cookie } }) });
const reset = () => post('/api/demo/reset');
const startTour = async () => (await post('/api/demo/tour')).json<{ tripId: string }>().tripId;

/** Lena schließt ab und wählt Hostel Altona; die Outbox reserviert und verschickt die Zahlungslinks. */
async function toPayment(tripId: string): Promise<void> {
  const cookie = await loginAs(app, 'lena');
  const call = (method: 'GET' | 'POST', path: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/trips/${tripId}${path}`,
      headers: { cookie },
      ...(payload && { payload }),
    });
  const { trip } = (await call('GET', '')).json<{ trip: { proposals: { id: string }[] } }>();
  await call('POST', '/vote/close', { proposalId: trip.proposals[0]!.id });
  const worker = testOutboxWorker(db, new MockPartnerGateway());
  expect((await call('POST', '/offers/refresh')).statusCode).toBe(204);
  const { offers } = (await call('GET', '/offers')).json<{
    offers: { id: string; accommodation: { name: string } }[];
  }>();
  const altona = offers.find((offer) => offer.accommodation.name === 'Hostel Altona')!;
  expect((await call('POST', `/offers/${altona.id}/choose`)).statusCode).toBeLessThan(300);
  for (let run = 0; run < 5; run += 1) await worker.runDue();
}

beforeAll(async () => {
  app = await testApp(db, { demoMode: true });
});
beforeEach(async () => {
  expect((await reset()).statusCode).toBe(204);
});
afterAll(async () => {
  await reset();
  await app.close();
  await db.$disconnect();
});

describe('Demo-Modus', () => {
  it('ist ohne DEMO_MODE nicht erreichbar', async () => {
    const plain = await testApp(db);
    try {
      expect((await plain.inject('/api/demo')).json()).toEqual({ enabled: false });
      for (const url of [
        '/api/demo/reset',
        '/api/demo/tour',
        `/api/demo/tour/${crypto.randomUUID()}/group-payments`,
      ]) {
        expect((await plain.inject({ method: 'POST', url })).statusCode).toBe(404);
      }
      expect(await db.trip.count()).toBeGreaterThan(0);
    } finally {
      await plain.close();
    }
    expect((await app.inject('/api/demo')).json()).toEqual({ enabled: true });
  });

  it('setzt alles auf den Ausgangszustand zurück, ohne jemanden abzumelden', async () => {
    const titles = async () =>
      await db.trip.findMany({ orderBy: { number: 'asc' }, select: { number: true, title: true } });
    const initial = await titles();
    expect(initial[0]).toEqual({ number: 2041, title: 'Weekend Hamburg' });

    const cookie = await loginAs(app, 'lena');
    const seedTrip = await db.trip.findFirstOrThrow({ where: { title: 'Weekend Hamburg' } });
    await app.inject({
      method: 'POST',
      url: `/api/trips/${seedTrip.id}/participants`,
      headers: { cookie },
      payload: { name: 'Gast', email: 'gast@example.org', language: 'de' },
    });
    expect(await db.traveler.count({ where: { email: 'gast@example.org' } })).toBe(1);
    await startTour();

    expect((await reset()).statusCode).toBe(204);
    expect(await titles()).toEqual(initial);
    expect(await db.traveler.count({ where: { email: 'gast@example.org' } })).toBe(0);
    expect(await db.processInstance.count()).toBe(initial.length);
    const me = await app.inject({ url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
  });

  it('Erstbefüllung legt Beispieldaten nur in einer leeren Datenbank an', async () => {
    const runner = await testRunner(db);
    const ids = async () => (await db.trip.findMany({ select: { id: true } })).map((t) => t.id).sort();
    const before = await ids();
    expect(await seedIfEmpty(db, runner)).toBe(false);
    expect(await ids()).toEqual(before);

    await db.processInstance.deleteMany();
    await db.trip.deleteMany();
    expect(await seedIfEmpty(db, runner)).toBe(true);
    expect(await db.trip.count()).toBe(before.length);
  });

  it('gleichzeitiges Zurücksetzen läuft nur einmal', async () => {
    const before = await db.trip.count();
    const answers = await Promise.all([reset(), reset(), reset()]);
    expect(answers.map((a) => a.statusCode)).toEqual([204, 204, 204]);
    expect(await db.trip.count()).toBe(before);
  });

  it('gibt jedem Durchlauf eine eigene Reise und räumt nur alte Demo-Reisen auf', async () => {
    const [first, second] = [await startTour(), await startTour()];
    expect(first).not.toBe(second);
    await db.trip.update({
      where: { id: first },
      data: { tourStartedAt: new Date(Date.now() - 25 * 60 * 60_000) },
    });
    const before = await db.trip.count({ where: { tourStartedAt: null } });
    await startTour();
    expect(await db.trip.findUnique({ where: { id: first } })).toBeNull();
    expect(await db.processInstance.findUnique({ where: { businessKey: first } })).toBeNull();
    expect((await db.trip.findUniqueOrThrow({ where: { id: second } })).title).toBe(TOUR_TRIP_TITLE);
    expect(await db.trip.count({ where: { tourStartedAt: null } })).toBe(before);
  });

  it('bezahlt nur Jonas, Mia und Paul – und beim zweiten Mal nichts mehr', async () => {
    const tripId = await startTour();
    await toPayment(tripId);
    const url = `/api/demo/tour/${tripId}/group-payments`;
    expect((await post(url)).json()).toEqual({ open: 0 });
    const payments = await db.payment.findMany({ where: { tripId }, include: { traveler: true } });
    const paid = payments.filter((p) => p.status === 'PAID').map((p) => p.traveler.name);
    expect(paid.sort()).toEqual(['Jonas Keller', 'Mia Bauer', 'Paul Thiel']);

    expect((await post(url)).json()).toEqual({ open: 0 });
    expect(await db.paymentAttempt.count({ where: { payment: { tripId } } })).toBe(3);
  });

  it('spielt die Regie nur für Demo-Reisen', async () => {
    const seedTrip = await db.trip.findFirstOrThrow({ where: { title: 'Weekend Hamburg' } });
    expect((await post(`/api/demo/tour/${seedTrip.id}/group-payments`)).statusCode).toBe(404);
    expect((await post('/api/demo/tour/keine-id/group-payments')).statusCode).toBe(404);
  });
});
