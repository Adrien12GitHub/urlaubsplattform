import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openCaseOnDeadline } from '../src/cases/deadline.ts';
import type { Db } from '../src/db.ts';
import { MemoryMailer } from '../src/notifications/mailer.ts';
import type { OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPartnerGateway, NO_FAULTS } from '../src/partners/partner-gateway.ts';
import type { MockPaymentProvider } from '../src/payments/mock-payment-provider.ts';
import { loginAs, testApp, testDb, testOutboxWorker, testPaymentProvider, testRunner } from './helpers.ts';

/**
 * Scheibe 5 über die API: Supportfall, interne Notizen, Zahlungslink neu senden, Vier-Augen-Freigabe, 48-Std.-Frist.
 * Szenario „Zahlungsfehler“: Sofías Karte wird abgelehnt, sie meldet das Problem, das Buchungsmanagement klärt.
 */
type Persona = 'lena' | 'sofia' | 'jonas' | 'mia' | 'mara' | 'tobias' | 'katrin';

let db: Db;
let app: FastifyInstance;
let worker: OutboxWorker;
let payments: MockPaymentProvider;
let partners: MockPartnerGateway;
let mailer: MemoryMailer;
const cookies: Record<string, string> = {};
const createdTripIds: string[] = [];

const NOTE = 'Kundin um 10:15 per Mail angeschrieben';
const PROBLEM = 'My card was declined, can you help?';

async function call(persona: Persona, method: 'GET' | 'POST', url: string, payload?: unknown) {
  return app.inject({
    method,
    url,
    headers: { cookie: cookies[persona]! },
    ...(payload !== undefined && { payload: payload as object }),
  });
}

async function detail(persona: Persona, tripId: string) {
  const res = await call(persona, 'GET', `/api/trips/${tripId}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().trip;
}

async function settle() {
  for (let round = 0; round < 5 && (await worker.runDue()) > 0; round += 1);
}

async function activeSteps(tripId: string) {
  return (await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } })).activeSteps;
}

/** Lena, Sofía, Jonas und ein Gast; Angebot gewählt, reserviert, Zahlungslinks verschickt */
async function tripAwaitingPayment(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Fall',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents: 12_000,
    participants: [
      { name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' },
      { name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' },
      { name: 'Gast Person', email: `gast-${randomUUID()}@example.org`, language: 'de' },
    ],
  });
  expect(created.statusCode, created.body).toBe(201);
  const tripId = created.json().id as string;
  createdTripIds.push(tripId);
  const proposalId = (await detail('lena', tripId)).proposals[0].id;
  await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId });
  await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`);
  const [cheapest] = (await call('lena', 'GET', `/api/trips/${tripId}/offers`)).json().offers;
  expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest.id}/choose`)).statusCode).toBe(
    204,
  );
  await settle();
  return tripId;
}

async function pay(payUrl: string, method: 'CARD' | 'PAYPAL' | 'TRANSFER') {
  return app.inject({
    method: 'POST',
    url: `/mock/payments/links/${payUrl.split('/pay/')[1]}/pay`,
    payload: { method },
  });
}

/** Alle außer Sofía zahlen, Sofías Karte wird abgelehnt (Szenario 2) */
async function everyoneButSofiaPaid(tripId: string) {
  for (const persona of ['lena', 'jonas'] as const) {
    expect((await pay((await detail(persona, tripId)).myPayment.payUrl, 'PAYPAL')).statusCode).toBe(200);
  }
  const guest = await db.payment.findFirstOrThrow({
    where: { tripId, traveler: { email: { startsWith: 'gast-' } } },
  });
  await pay(guest.linkUrl!, 'TRANSFER');
  expect((await pay((await detail('sofia', tripId)).myPayment.payUrl, 'CARD')).json().outcome).toBe(
    'declined',
  );
}

async function sofiaReports(tripId: string): Promise<string> {
  const res = await call('sofia', 'POST', `/api/trips/${tripId}/problems`, { problem: PROBLEM });
  expect(res.statusCode, res.body).toBe(201);
  const supportCase = await db.supportCase.findFirstOrThrow({ where: { tripId, source: 'CUSTOMER_REPORT' } });
  return supportCase.id;
}

beforeAll(async () => {
  db = testDb();
  payments = testPaymentProvider(db);
  partners = new MockPartnerGateway();
  mailer = new MemoryMailer();
  app = await testApp(db, { paymentProvider: payments, partners });
  worker = testOutboxWorker(db, partners, { payments, mailer });
  for (const persona of ['lena', 'sofia', 'jonas', 'mia', 'mara', 'tobias', 'katrin'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  Object.assign(partners.faults, { ...NO_FAULTS, soldOut: [] });
  mailer.sent.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await db.traveler.deleteMany({ where: { email: { startsWith: 'gast-' } } });
  await app.close();
  await db.$disconnect();
});

describe('Problem melden (Kund:in) – Nachricht „Supportfall eröffnet“', () => {
  it('unterbricht „Zahlung abwickeln“: Aufgabe 10 ist dran, Sofía sieht „Wir kümmern uns“', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const res = await call('sofia', 'POST', `/api/trips/${tripId}/problems`, { problem: PROBLEM });
    expect(res.statusCode).toBe(201);
    expect(res.json().number).toBeGreaterThanOrEqual(7001);

    expect(await activeSteps(tripId)).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
    expect((await detail('lena', tripId)).currentStep).toMatchObject({
      key: 'resolveCase',
      lane: 'bookingStaff',
    });
    const sofia = await detail('sofia', tripId);
    expect(sofia.myReport).toMatchObject({ status: 'OPEN' });
    expect(sofia.can['case.report']).toBe(true);
    // nur einmal gleichzeitig
    expect(
      (await call('sofia', 'POST', `/api/trips/${tripId}/problems`, { problem: 'Again' })).json().code,
    ).toBe('alreadyReported');
  });

  it('Rechte: Außenstehende 404, Backoffice 403, vor der Buchung 409, leerer Text 400', async () => {
    const tripId = await tripAwaitingPayment();
    expect(
      (await call('mia', 'POST', `/api/trips/${tripId}/problems`, { problem: PROBLEM })).statusCode,
    ).toBe(404);
    expect(
      (await call('mara', 'POST', `/api/trips/${tripId}/problems`, { problem: PROBLEM })).statusCode,
    ).toBe(403);
    expect((await call('sofia', 'POST', `/api/trips/${tripId}/problems`, { problem: '  ' })).statusCode).toBe(
      400,
    );

    const planning = await call('lena', 'POST', '/api/trips', {
      title: 'Testreise Fall früh',
      destination: 'Hamburg',
      proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
      voteEndsAt: '2027-01-20T18:00:00+01:00',
      budgetPerPersonCents: 12_000,
      participants: [{ name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' }],
    });
    createdTripIds.push(planning.json().id);
    const early = await call('lena', 'POST', `/api/trips/${planning.json().id}/problems`, {
      problem: PROBLEM,
    });
    expect(early.statusCode).toBe(409);
  });
});

describe('Maske 4: Fall bearbeiten (Buchungsmanagement)', () => {
  it('Kund:innen sehen keine Fälle; Mara findet den Fall mit Zahlungsstand und Sprache', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);

    expect((await call('lena', 'GET', '/api/cases')).statusCode).toBe(403);
    expect((await call('sofia', 'GET', `/api/cases/${caseId}`)).statusCode).toBe(403);

    const list = (await call('mara', 'GET', '/api/cases?query=Testreise Fall')).json().cases;
    expect(list.find((c: { id: string }) => c.id === caseId)).toMatchObject({
      status: 'OPEN',
      source: 'CUSTOMER_REPORT',
      payments: { paid: 3, declined: 1, total: 4 },
    });

    const view = (await call('mara', 'GET', `/api/cases/${caseId}`)).json().case;
    expect(view).toMatchObject({
      problem: PROBLEM,
      reportedBy: { name: 'Sofía Martínez', language: 'en' },
      awaitingResolution: true,
      can: { note: true, resolve: true, resendLink: true, requestApproval: true },
    });
    expect(view.paymentList).toContainEqual(
      expect.objectContaining({ name: 'Sofía Martínez', status: 'DECLINED', method: 'CARD', language: 'en' }),
    );
    // Leitung liest, bearbeitet aber nicht (Fall: R)
    const katrin = (await call('katrin', 'GET', `/api/cases/${caseId}`)).json().case;
    expect(katrin.can).toMatchObject({
      note: false,
      resolve: false,
      resendLink: false,
      requestApproval: true,
    });
  });

  it('interne Notizen: nur Backoffice – nie in Kunden-Antworten (auch nicht im Verlauf)', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);

    expect((await call('mara', 'POST', `/api/cases/${caseId}/notes`, { text: NOTE })).statusCode).toBe(204);
    expect((await call('katrin', 'POST', `/api/cases/${caseId}/notes`, { text: NOTE })).statusCode).toBe(403);
    expect((await call('lena', 'POST', `/api/cases/${caseId}/notes`, { text: NOTE })).statusCode).toBe(403);
    expect((await call('mara', 'POST', `/api/cases/${caseId}/notes`, { text: '' })).statusCode).toBe(400);

    const view = (await call('mara', 'GET', `/api/cases/${caseId}`)).json().case;
    expect(view.notes).toEqual([expect.objectContaining({ authorName: 'Mara Klein', text: NOTE })]);

    for (const persona of ['lena', 'sofia', 'jonas'] as const) {
      for (const url of [`/api/trips/${tripId}`, '/api/trips']) {
        const body = (await call(persona, 'GET', url)).body;
        expect(body).not.toContain(NOTE);
        expect(body).not.toContain(PROBLEM);
        expect(body).not.toMatch(/"notes"|internalNote/);
      }
    }
  });

  it('„Zahlungslink neu senden (EN)“ ohne Karte: Abgelehnt → Offen, Sofía zahlt per PayPal → Reise gebucht, Fall erledigt', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);
    const oldUrl = (await db.payment.findFirstOrThrow({ where: { tripId, status: 'DECLINED' } })).linkUrl!;
    const sofiaPayment = (await call('mara', 'GET', `/api/cases/${caseId}`))
      .json()
      .case.paymentList.find((p: { name: string }) => p.name === 'Sofía Martínez');

    // Leitung und Kund:innen dürfen das nicht
    const resendUrl = `/api/cases/${caseId}/payments/${sofiaPayment.id}/resend`;
    mailer.sent.length = 0;
    expect((await call('katrin', 'POST', resendUrl, { withoutCard: true })).statusCode).toBe(403);
    expect((await call('sofia', 'POST', resendUrl, { withoutCard: true })).statusCode).toBe(403);
    expect((await call('mara', 'POST', resendUrl, { withoutCard: true })).statusCode).toBe(204);
    await settle();

    expect(mailer.sent).toEqual([expect.objectContaining({ to: 'sofia.martinez@example.org' })]);
    expect(mailer.sent[0]!.subject).toMatch(/^Your share/);
    const sofia = await detail('sofia', tripId);
    expect(sofia.myPayment).toMatchObject({ status: 'OPEN' });
    expect(sofia.myPayment.payUrl).not.toBe(oldUrl);
    expect((await pay(oldUrl, 'PAYPAL')).statusCode).toBe(409);
    expect((await pay(sofia.myPayment.payUrl, 'CARD')).json().code).toBe('methodNotAllowed');
    expect((await pay(sofia.myPayment.payUrl, 'PAYPAL')).json().outcome).toBe('succeeded');

    // Aufgabe 10 erledigt (alle bezahlt) → Buchungen bestätigen → „Reise gebucht“ → Aufgabe 8
    expect(await activeSteps(tripId)).toEqual(['Task_8_TreffpunktFestlegen']);
    expect((await detail('lena', tripId)).status).toBe('BOOKED');
    expect((await db.supportCase.findUniqueOrThrow({ where: { id: caseId } })).status).toBe('RESOLVED');
    expect((await detail('sofia', tripId)).myReport.status).toBe('RESOLVED');
    await settle();
    expect((await db.booking.findMany({ where: { tripId } })).map((b) => b.status)).toEqual([
      'CONFIRMED',
      'CONFIRMED',
    ]);
    expect((await call('mara', 'POST', resendUrl, {})).statusCode).toBe(409);
  });
});

describe('Maske 5: Freigabe (Vier-Augen-Prinzip)', () => {
  it('Mara beantragt, Katrin gibt frei → gebucht, Zahlung bleibt offen; nie zweimal', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);

    const tooShort = await call('mara', 'POST', `/api/cases/${caseId}/approvals`, { reason: 'kurz' });
    expect(tooShort.statusCode).toBe(400);
    const requested = await call('mara', 'POST', `/api/cases/${caseId}/approvals`, {
      reason: 'Kundin zahlt per Überweisung, Reservierung läuft heute ab',
    });
    expect(requested.statusCode).toBe(201);
    const approvalId = requested.json().id as string;
    expect(
      (
        await call('tobias', 'POST', `/api/cases/${caseId}/approvals`, { reason: 'Noch ein Antrag bitte' })
      ).json().code,
    ).toBe('approvalPending');

    // Buchungsmanagement entscheidet nicht – auch nicht der Kollege
    const decide = (persona: Persona, decision: string) =>
      call(persona, 'POST', `/api/approvals/${approvalId}/decision`, { decision });
    expect((await decide('mara', 'GRANTED')).statusCode).toBe(403);
    expect((await decide('tobias', 'GRANTED')).statusCode).toBe(403);
    expect((await decide('lena', 'GRANTED')).statusCode).toBe(403);

    const pending = (await call('katrin', 'GET', '/api/approvals')).json().approvals;
    expect(pending.find((a: { id: string }) => a.id === approvalId)).toMatchObject({
      requestedByName: 'Mara Klein',
      decision: { allowed: true },
      payments: { paid: 3, total: 4 },
    });
    expect((await decide('katrin', 'GRANTED')).statusCode).toBe(204);

    expect((await detail('lena', tripId)).status).toBe('BOOKED');
    expect((await db.payment.findFirstOrThrow({ where: { tripId, status: { not: 'PAID' } } })).status).toBe(
      'DECLINED',
    );
    expect((await db.supportCase.findUniqueOrThrow({ where: { id: caseId } })).status).toBe('RESOLVED');
    expect((await decide('katrin', 'REJECTED')).statusCode).toBe(409);
  });

  it('Katrin entscheidet nie über den eigenen Antrag (Maske 5: gesperrt mit Begründung)', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);
    const own = await call('katrin', 'POST', `/api/cases/${caseId}/approvals`, {
      reason: 'Leitung beantragt selbst',
    });
    expect(own.statusCode).toBe(201);

    const view = (await call('katrin', 'GET', '/api/approvals'))
      .json()
      .approvals.find((a: { id: string }) => a.id === own.json().id);
    expect(view.decision).toEqual({ allowed: false, code: 'ownRequest' });
    const res = await call('katrin', 'POST', `/api/approvals/${own.json().id}/decision`, {
      decision: 'GRANTED',
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('ownRequest');
    expect(await activeSteps(tripId)).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
  });

  it('Ablehnung: Aufgabe 10 bleibt, ein neuer Antrag ist möglich', async () => {
    const tripId = await tripAwaitingPayment();
    await everyoneButSofiaPaid(tripId);
    const caseId = await sofiaReports(tripId);
    const { id } = (
      await call('mara', 'POST', `/api/cases/${caseId}/approvals`, {
        reason: 'Bitte freigeben, Kundin zahlt bald',
      })
    ).json();
    expect(
      (await call('katrin', 'POST', `/api/approvals/${id}/decision`, { decision: 'REJECTED' })).statusCode,
    ).toBe(204);
    expect(await activeSteps(tripId)).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
    expect(
      (
        await call('mara', 'POST', `/api/cases/${caseId}/approvals`, {
          reason: 'Zweiter Versuch mit Begründung',
        })
      ).statusCode,
    ).toBe(201);
  });
});

describe('Fälle, die die Plattform eröffnet', () => {
  it('48 Std. ohne vollständige Zahlung → Timer feuert, Fall „Zahlungsfrist“, Aufgabe 10', async () => {
    const tripId = await tripAwaitingPayment();
    const runner = await testRunner(db);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 48 * 3_600_000 + 60_000 });
    expect(await runner.resumeDueTimers(new Date(), openCaseOnDeadline)).toContain(tripId);

    expect(await activeSteps(tripId)).toEqual(['Task_10_FehlgeschlageneBuchungKlaeren']);
    const supportCase = await db.supportCase.findFirstOrThrow({ where: { tripId } });
    expect(supportCase).toMatchObject({ source: 'PAYMENT_DEADLINE', status: 'OPEN' });
    expect(supportCase.problem).toBe('Zahlungsfrist (48 Std.) abgelaufen: 0 von 4 Anteilen bezahlt');
  });

  it('Partner lehnt die Reservierung ab → Fall „Buchung fehlgeschlagen“', async () => {
    partners.faults.rail = 'reject';
    const tripId = await tripAwaitingPayment();
    const supportCase = await db.supportCase.findFirstOrThrow({ where: { tripId } });
    expect(supportCase).toMatchObject({ source: 'BOOKING_FAILED', status: 'OPEN' });
    expect(supportCase.problem).toMatch(/^Nordbahn hat die Reservierung abgelehnt/);
  });
});
