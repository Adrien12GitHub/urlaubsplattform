import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { MemoryMailer } from '../src/notifications/mailer.ts';
import type { OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPartnerGateway } from '../src/partners/partner-gateway.ts';
import type { MockPaymentProvider } from '../src/payments/mock-payment-provider.ts';
import { WEBHOOK_PATH } from '../src/payments/mock-payment-routes.ts';
import { signWebhook } from '../src/payments/webhook-signature.ts';
import {
  loginAs,
  TEST_WEBHOOK_SECRET,
  testApp,
  testDb,
  testOutboxWorker,
  testPaymentProvider,
} from './helpers.ts';

/**
 * Scheibe 4 über die API: Zahlung je Anteil (Teilprozess „Zahlung abwickeln“). Gruppe: Lena, Sofía (EN, Karte wird
 * abgelehnt), Jonas und ein Gast – Hostel Altona + ICE 512 für 4 Personen = 460 €, also 115 € je Anteil.
 */
let db: Db;
let app: FastifyInstance;
let worker: OutboxWorker;
let payments: MockPaymentProvider;
let mailer: MemoryMailer;
const cookies: Record<string, string> = {};
const createdTripIds: string[] = [];

type Persona = 'lena' | 'sofia' | 'jonas' | 'mia' | 'mara';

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

/** Outbox abarbeiten, bis nichts mehr fällig ist (Zahlungslinks erzeugen E-Mail-Aufträge) */
async function settle() {
  for (let round = 0; round < 5 && (await worker.runDue()) > 0; round += 1);
}

/** Reise mit gewähltem Angebot, reservierten Leistungen und verschickten Zahlungslinks */
async function tripAwaitingPayment(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Zahlung',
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
  expect((await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId })).statusCode).toBe(
    204,
  );
  expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`)).statusCode).toBe(204);
  const [cheapest] = (await call('lena', 'GET', `/api/trips/${tripId}/offers`)).json().offers;
  expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest.id}/choose`)).statusCode).toBe(
    204,
  );
  await settle();
  return tripId;
}

function linkIdOf(payUrl: string): string {
  return payUrl.split('/pay/')[1]!;
}

/** Zahlseite des simulierten Zahlungsdienstes – ohne Sitzung, berechtigt nur über den Link */
async function pay(payUrl: string, method: 'CARD' | 'PAYPAL' | 'TRANSFER', testCard?: 'success' | 'decline') {
  return app.inject({
    method: 'POST',
    url: `/mock/payments/links/${linkIdOf(payUrl)}/pay`,
    payload: { method, ...(testCard && { testCard }) },
  });
}

async function payAs(persona: Persona, tripId: string, method: 'CARD' | 'PAYPAL' | 'TRANSFER' = 'PAYPAL') {
  const { myPayment } = await detail(persona, tripId);
  const res = await pay(myPayment.payUrl, method);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as { outcome: string; returnUrl: string };
}

/** Gast hat kein Login – sein Link steht nur in der E-Mail bzw. in der Datenbank */
async function payGuest(tripId: string) {
  const guest = await db.payment.findFirstOrThrow({
    where: { tripId, traveler: { email: { startsWith: 'gast-' } } },
  });
  expect((await pay(guest.linkUrl!, 'TRANSFER')).statusCode).toBe(200);
}

function postWebhook(body: object, signature?: string) {
  const payload = JSON.stringify(body);
  return app.inject({
    method: 'POST',
    url: WEBHOOK_PATH,
    headers: {
      'content-type': 'application/json',
      'x-signature': signature ?? signWebhook(payload, TEST_WEBHOOK_SECRET),
    },
    payload,
  });
}

beforeAll(async () => {
  db = testDb();
  payments = testPaymentProvider(db);
  mailer = new MemoryMailer();
  app = await testApp(db, { paymentProvider: payments });
  worker = testOutboxWorker(db, new MockPartnerGateway(), { payments, mailer });
  for (const persona of ['lena', 'sofia', 'jonas', 'mia', 'mara'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  payments.faults.duplicateWebhook = false;
  mailer.sent.length = 0;
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await db.traveler.deleteMany({ where: { email: { startsWith: 'gast-' } } });
  await app.close();
  await db.$disconnect();
});

describe('Zahlungslinks an alle senden (Sendeaufgabe)', () => {
  it('legt je Teilnahme einen offenen Anteil an und schreibt jeder Person in ihrer Sprache', async () => {
    const tripId = await tripAwaitingPayment();

    const rows = await db.payment.findMany({ where: { tripId } });
    expect(rows).toHaveLength(4);
    expect(rows.every((p) => p.status === 'OPEN' && p.amountCents === 11_500 && p.linkUrl)).toBe(true);

    expect(mailer.sent).toHaveLength(4);
    const toSofia = mailer.sent.find((m) => m.to === 'sofia.martinez@example.org')!;
    expect(toSofia.subject).toBe('Your share for “Testreise Zahlung”: €115.00');
    expect(toSofia.text).toMatch(/Pay here: http:\/\/localhost:5173\/pay\/pl_/);
    const toJonas = mailer.sent.find((m) => m.to === 'jonas.keller@example.org')!;
    expect(toJonas.subject).toBe('Dein Anteil für „Testreise Zahlung“: 115,00\u00a0€');

    const sent = await db.outboxMessage.findFirstOrThrow({ where: { tripId, type: 'sendPaymentLinks' } });
    expect(sent.status).toBe('SENT');
    expect((await detail('sofia', tripId)).history.map((h: { action: string }) => h.action)).toContain(
      'payment.linksSent',
    );
  });

  it('ist wiederholbar, ohne doppelte Anteile, Links oder E-Mails', async () => {
    const tripId = await tripAwaitingPayment();
    const links = (await db.payment.findMany({ where: { tripId } })).map((p) => p.providerLinkId).sort();
    mailer.sent.length = 0;

    await db.outboxMessage.updateMany({
      where: { tripId, type: 'sendPaymentLinks' },
      data: { status: 'WAITING' },
    });
    await settle();

    expect((await db.payment.findMany({ where: { tripId } })).map((p) => p.providerLinkId).sort()).toEqual(
      links,
    );
    expect(mailer.sent).toHaveLength(0);
  });
});

describe('Rechte: eigener Anteil, wer hat bezahlt (Fußnote ¹¹)', () => {
  it('Mitreisende sehen nur den eigenen Anteil samt Link, keine Übersicht', async () => {
    const tripId = await tripAwaitingPayment();
    const res = await call('sofia', 'GET', `/api/trips/${tripId}`);
    const trip = res.json().trip;
    expect(trip.myPayment).toMatchObject({ amountCents: 11_500, status: 'OPEN', method: null });
    expect(trip.myPayment.payUrl).toMatch(/\/pay\/pl_/);
    expect(trip.payments).toBeNull();
    expect(trip.can['payment.pay']).toBe(true);

    // Kein fremder Zahlungslink in der Antwort
    const others = await db.payment.findMany({
      where: { tripId, traveler: { email: { not: 'sofia.martinez@example.org' } } },
    });
    for (const other of others) expect(res.body).not.toContain(other.providerLinkId!);
  });

  it('Organisatorin sieht, wer bezahlt hat – ohne Zahlart und Beträge der anderen', async () => {
    const tripId = await tripAwaitingPayment();
    await payAs('jonas', tripId, 'PAYPAL');

    const lena = await detail('lena', tripId);
    expect(lena.payments).toHaveLength(4);
    expect(lena.payments).toContainEqual({ name: 'Jonas Keller', isMe: false, status: 'PAID' });
    expect(lena.payments).toContainEqual({ name: 'Lena Hoffmann', isMe: true, status: 'OPEN' });
    expect(JSON.stringify(lena.payments)).not.toMatch(/PAYPAL|amountCents|pay\//);
  });

  it('Backoffice liest alle Anteile mit Zahlart und Betrag, bezahlt aber nichts; Außenstehende sehen nichts', async () => {
    const tripId = await tripAwaitingPayment();
    await payAs('jonas', tripId, 'PAYPAL');

    const mara = await detail('mara', tripId);
    expect(mara.myPayment).toBeNull();
    expect(mara.can['payment.pay']).toBe(false);
    expect(mara.payments).toContainEqual({
      name: 'Jonas Keller',
      isMe: false,
      status: 'PAID',
      method: 'PAYPAL',
      amountCents: 11_500,
    });
    expect((await call('mia', 'GET', `/api/trips/${tripId}`)).statusCode).toBe(404);
  });
});

describe('Zahlungsdienst und Webhook', () => {
  it('Bezahlt: eigener Anteil „Bezahlt“, Link danach ungültig, kein Bezahlen mehr', async () => {
    const tripId = await tripAwaitingPayment();
    const { myPayment } = await detail('jonas', tripId);
    const view = await app.inject({
      method: 'GET',
      url: `/mock/payments/links/${linkIdOf(myPayment.payUrl)}`,
    });
    expect(view.json()).toMatchObject({ amountCents: 11_500, language: 'de', open: true });

    const result = await payAs('jonas', tripId, 'CARD');
    expect(result).toEqual({
      outcome: 'succeeded',
      returnUrl: `http://localhost:5173/trips/${tripId}?payment=submitted`,
    });

    const jonas = await detail('jonas', tripId);
    expect(jonas.myPayment).toMatchObject({ status: 'PAID', method: 'CARD', payUrl: null });
    expect(jonas.can['payment.pay']).toBe(false);
    expect((await pay(myPayment.payUrl, 'CARD')).json().code).toBe('paymentLinkUsed');
  });

  it('Fehlerfall Sofía: Karte abgelehnt → „Abgelehnt“, Prozess läuft weiter, kein erneuter Versuch über den alten Link', async () => {
    const tripId = await tripAwaitingPayment();
    const { myPayment } = await detail('sofia', tripId);
    expect((await pay(myPayment.payUrl, 'CARD')).json().outcome).toBe('declined');

    const sofia = await detail('sofia', tripId);
    expect(sofia.myPayment).toMatchObject({ status: 'DECLINED', payUrl: null });
    expect((await detail('lena', tripId)).payments).toContainEqual({
      name: 'Sofía Martínez',
      isMe: false,
      status: 'DECLINED',
    });
    expect((await pay(myPayment.payUrl, 'PAYPAL')).statusCode).toBe(409);
    const instance = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(instance.activeSteps).toContain('Sub_ZahlungAbwickeln');
  });

  it('Testkarte „abgelehnt“ lehnt auch bei anderen Personen ab', async () => {
    const tripId = await tripAwaitingPayment();
    const { myPayment } = await detail('jonas', tripId);
    expect((await pay(myPayment.payUrl, 'CARD', 'decline')).json().outcome).toBe('declined');
  });

  it('weist unsignierte und falsch signierte Webhooks ab (401)', async () => {
    const tripId = await tripAwaitingPayment();
    const payment = await db.payment.findFirstOrThrow({ where: { tripId } });
    const forged = {
      id: `evt_${randomUUID()}`,
      type: 'payment.succeeded',
      linkId: payment.providerLinkId,
      reference: payment.id,
      method: 'CARD',
      occurredAt: new Date().toISOString(),
    };
    expect((await postWebhook(forged, 'a'.repeat(64))).statusCode).toBe(401);
    expect((await postWebhook(forged, 'kaputt')).statusCode).toBe(401);
    const unsigned = await app.inject({ method: 'POST', url: WEBHOOK_PATH, payload: forged });
    expect(unsigned.statusCode).toBe(401);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('OPEN');
  });

  it('ist idempotent: derselbe Webhook zweimal ändert nur einmal (Fehler „doppelt“)', async () => {
    const tripId = await tripAwaitingPayment();
    payments.faults.duplicateWebhook = true;
    await payAs('jonas', tripId, 'PAYPAL');

    const payment = await db.payment.findFirstOrThrow({
      where: { tripId, traveler: { email: 'jonas.keller@example.org' } },
    });
    expect(payment.status).toBe('PAID');
    const entries = await db.auditLogEntry.findMany({
      where: { entityId: payment.id, action: 'payment.paid' },
    });
    expect(entries).toHaveLength(1);
  });

  it('ignoriert Webhooks zu veralteten Links', async () => {
    const tripId = await tripAwaitingPayment();
    const payment = await db.payment.findFirstOrThrow({ where: { tripId } });
    const res = await postWebhook({
      id: `evt_${randomUUID()}`,
      type: 'payment.succeeded',
      linkId: 'pl_veralteter-link-0000',
      reference: payment.id,
      method: 'CARD',
      occurredAt: new Date().toISOString(),
    });
    expect(res.json()).toEqual({ outcome: 'ignored' });
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('OPEN');
  });
});

describe('Alle Anteile bezahlt → Buchungen bestätigen → „Reise gebucht“', () => {
  it('führt den Prozess bis zum Treffpunkt (Aufgabe 8) und bestätigt Unterkunft und Bahn', async () => {
    const tripId = await tripAwaitingPayment();
    await payAs('lena', tripId, 'CARD');
    await payAs('jonas', tripId, 'TRANSFER');
    await payAs('sofia', tripId, 'PAYPAL');
    expect((await detail('lena', tripId)).status).toBe('PLAN_FIXED');
    await payGuest(tripId);

    const lena = await detail('lena', tripId);
    expect(lena.status).toBe('BOOKED');
    expect(lena.currentStep).toMatchObject({ lane: 'organizer' });
    expect(lena.history.map((h: { action: string }) => h.action)).toEqual(
      expect.arrayContaining(['payments.allPaid', 'trip.statusChanged']),
    );
    // einzelne Zahlungen erscheinen nicht im Verlauf der Kund:innen
    expect(lena.history.map((h: { action: string }) => h.action)).not.toContain('payment.paid');

    await settle();
    const bookings = await db.booking.findMany({ where: { tripId }, orderBy: { kind: 'asc' } });
    expect(bookings.map((b) => b.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
    const sofia = await detail('sofia', tripId);
    expect(sofia.bookings.map((b: { status: string }) => b.status)).toEqual(['CONFIRMED', 'CONFIRMED']);
  });
});
