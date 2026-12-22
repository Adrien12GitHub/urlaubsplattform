import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { MockPartnerGateway } from '../src/partners/partner-gateway.ts';
import { seedDemoTrips } from '../src/seed/demo-trips.ts';
import { loginAs, testApp, testDb, testOutboxWorker, testPaymentProvider, testRunner } from './helpers.ts';

/** Scheibe 7: Kennzahlen für Katrin und Einzelfall mit Schrittverlauf */
type Persona = 'lena' | 'sofia' | 'mara' | 'katrin';
const HOUR = 3_600_000;
/** Weit weg von den Daten anderer Tests, damit nur die Vergleichsreisen im Zeitraum liegen */
const FUTURE = new Date('2031-06-15T12:00:00Z');
const GROUP = { participations: { some: { traveler: { email: 'nina.vogt@example.org' } } } };

let db: Db;
let app: FastifyInstance;
let futureApp: FastifyInstance;
const cookies = {} as Record<Persona, string>;
const createdTripIds: string[] = [];

const call = (persona: Persona, method: 'GET' | 'POST', url: string, payload?: object, target = app) =>
  target.inject({ method, url, headers: { cookie: cookies[persona] }, ...(payload && { payload }) });
const dashboardOf = async (target: FastifyInstance, days = 30) =>
  (await call('katrin', 'GET', `/api/dashboard?days=${days}`, undefined, target)).json().dashboard;

async function createTrip(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Dashboard',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents: 12_000,
    participants: [{ name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' }],
  });
  expect(created.statusCode, created.body).toBe(201);
  const id = created.json().id as string;
  createdTripIds.push(id);
  return id;
}

async function closeVote(tripId: string) {
  const { proposals } = (await call('lena', 'GET', `/api/trips/${tripId}`)).json().trip;
  await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: proposals[0].id });
}

const processOf = async (tripId: string) =>
  (await call('katrin', 'GET', `/api/trips/${tripId}/process`)).json().process;

beforeAll(async () => {
  db = testDb();
  app = await testApp(db);
  futureApp = await testApp(db, { clock: () => FUTURE });
  for (const persona of ['lena', 'sofia', 'mara', 'katrin'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

afterAll(async () => {
  const demo = await db.trip.findMany({ where: GROUP, select: { id: true } });
  const ids = [...createdTripIds, ...demo.map((t) => t.id)];
  await db.trip.deleteMany({ where: { id: { in: ids } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: ids } } });
  await app.close();
  await futureApp.close();
  await db.$disconnect();
});

describe('Rechte', () => {
  it('Dashboard nur für die Leitung, Einzelfall fürs Backoffice, Kund:innen nie', async () => {
    const tripId = await createTrip();
    const expected: [string, Record<Persona, number>][] = [
      ['/api/dashboard', { katrin: 200, mara: 403, lena: 403, sofia: 403 }],
      ['/api/dashboard/steps/vote', { katrin: 200, mara: 403, lena: 403, sofia: 403 }],
      [`/api/trips/${tripId}/process`, { katrin: 200, mara: 200, lena: 403, sofia: 403 }],
      ['/api/process-model', { katrin: 200, mara: 200, lena: 403, sofia: 403 }],
    ];
    for (const [url, statuses] of expected) {
      for (const [persona, status] of Object.entries(statuses)) {
        expect((await call(persona as Persona, 'GET', url)).statusCode, `${persona} ${url}`).toBe(status);
      }
      expect((await app.inject({ url })).statusCode).toBe(401);
    }
  });

  it('unbekannter Schritt und unbekannte Reise → 404', async () => {
    expect((await call('katrin', 'GET', '/api/dashboard/steps/quatsch')).statusCode).toBe(404);
    const missing = '/api/trips/00000000-0000-4000-8000-000000000000/process';
    expect((await call('katrin', 'GET', missing)).statusCode).toBe(404);
  });
});

describe('Schrittverlauf', () => {
  it('folgt der Engine: Abstimmung verlassen, Angebote betreten; Reise steht in der Liste des Schritts', async () => {
    const tripId = await createTrip();
    expect((await processOf(tripId)).stays).toEqual([
      expect.objectContaining({ step: 'vote', leftAt: null }),
    ]);
    await closeVote(tripId);
    const process = await processOf(tripId);
    expect(process.stays).toEqual([
      expect.objectContaining({ step: 'vote', leftAt: expect.any(String) }),
      expect.objectContaining({ step: 'compareOffers', leftAt: null }),
    ]);
    expect(process.activeSteps).toContain('Task_5_AngeboteVergleichen');
    expect(process.history.map((h: { action: string }) => h.action)).toContain('vote.closed');

    const inStep = async (step: string) =>
      (await call('katrin', 'GET', `/api/dashboard/steps/${step}`))
        .json()
        .trips.map((t: { id: string }) => t.id);
    expect(await inStep('compareOffers')).toContain(tripId);
    expect(await inStep('vote')).not.toContain(tripId);
  });

  it('Budget erhöhen beginnt Aufgabe 5 neu: zwei Aufenthalte', async () => {
    const tripId = await createTrip();
    await closeVote(tripId);
    const raised = await call('lena', 'POST', `/api/trips/${tripId}/budget`, {
      budgetPerPersonCents: 20_000,
    });
    expect(raised.statusCode, raised.body).toBeLessThan(300);
    const offers = (await processOf(tripId)).stays.filter(
      (s: { step: string }) => s.step === 'compareOffers',
    );
    expect(offers.map((s: { leftAt: string | null }) => s.leftAt === null)).toEqual([false, true]);
  });
});

describe('Kennzahlen', () => {
  it('rechnet mit den Vergleichsreisen; der Zeitraum ist umschaltbar, der Seed mehrfach ausführbar', async () => {
    const runner = await testRunner(db);
    await seedDemoTrips(db, runner, FUTURE);
    await seedDemoTrips(db, runner, FUTURE);
    expect(await db.trip.count({ where: GROUP })).toBe(6);

    const month = await dashboardOf(futureApp);
    const payment = month.steps.find((s: { step: string }) => s.step === 'payment');
    expect(payment.averageMs).toBe(((31 + 40 + 28 + 36) / 4) * HOUR);
    expect(month.payments).toMatchObject({ succeeded: 12, total: 13, belowTarget: true });
    expect(month.payments.byMethod.map((m: { method: string }) => m.method)).toEqual([
      'CARD',
      'PAYPAL',
      'TRANSFER',
    ]);
    // Dauern 53, 40, 28 und 36 Std. → Median 38
    expect(month.confirmation).toMatchObject({ booked: 4, medianMs: 38 * HOUR, overTarget: false });

    expect((await dashboardOf(futureApp, 7)).confirmation).toMatchObject({ booked: 1, overTarget: true });
    expect((await dashboardOf(futureApp, 90)).confirmation.booked).toBe(5);
    expect((await dashboardOf(futureApp, 12)).days).toBe(30);
  });

  it('zählt Zahlungsversuche und listet den offenen Fall ohne Problemtext und Namen', async () => {
    const payments = testPaymentProvider(db);
    const worker = testOutboxWorker(db, new MockPartnerGateway(), { payments });
    const paying = await testApp(db, { paymentProvider: payments });
    const before = await dashboardOf(app);
    const tripId = await createTrip();
    await closeVote(tripId);
    await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`);
    const [cheapest] = (await call('lena', 'GET', `/api/trips/${tripId}/offers`)).json().offers;
    await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest.id}/choose`);
    for (let round = 0; round < 5 && (await worker.runDue()) > 0; round += 1);
    const { payUrl } = (await call('sofia', 'GET', `/api/trips/${tripId}`)).json().trip.myPayment;
    const declined = await paying.inject({
      method: 'POST',
      url: `/mock/payments/links/${payUrl.split('/pay/')[1]}/pay`,
      payload: { method: 'CARD' },
    });
    expect(declined.json().outcome).toBe('declined');
    await call('sofia', 'POST', `/api/trips/${tripId}/problems`, { problem: 'Geheimer Text zur Karte' });

    const after = await dashboardOf(app);
    expect(after.payments.total).toBe(before.payments.total + 1);
    expect(after.payments.succeeded).toBe(before.payments.succeeded);
    expect(after.confirmation.inProgress).toBe(before.confirmation.inProgress + 1);
    expect(after.exceptions).toContainEqual(
      expect.objectContaining({
        kind: 'case',
        status: 'OPEN',
        source: 'CUSTOMER_REPORT',
        trip: expect.objectContaining({ id: tripId }),
      }),
    );
    expect(JSON.stringify(after)).not.toMatch(/Geheimer Text|Sofía|@/);
    await paying.close();
  });
});
