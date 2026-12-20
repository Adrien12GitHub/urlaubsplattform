import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { backoffMs, MAX_ATTEMPTS, type OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPartnerGateway, NO_FAULTS } from '../src/partners/partner-gateway.ts';
import { loginAs, testApp, testDb, testOutboxWorker } from './helpers.ts';

/**
 * Scheibe 3 über die API: Angebote vergleichen (Aufgabe 5), Gateway „Preislich in Ordnung?“, Buchungen über die
 * Outbox gegen simulierte Partner. Gruppe: Lena + 3 Personen, Hamburg, 2 Nächte → Hostel Altona 460 € (115 € p. P.).
 */
const START = new Date('2027-01-10T12:00:00Z');
let now = START;
const clock = () => now;

let db: Db;
let app: FastifyInstance;
let partners: MockPartnerGateway;
let worker: OutboxWorker;
const cookies: Record<string, string> = {};
const createdTripIds: string[] = [];

async function call(
  persona: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: unknown,
) {
  return app.inject({
    method,
    url,
    headers: { cookie: cookies[persona]! },
    ...(payload !== undefined && { payload: payload as object }),
  });
}

/** Reise mit beendeter Abstimmung bei Aufgabe 5 – und frisch geladenen Angeboten */
async function tripAtCompareOffers(budgetPerPersonCents = 12_000): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Angebote',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents,
    participants: [
      { name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' },
      { name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' },
      { name: 'Gast Person', email: `gast-${randomUUID()}@example.org`, language: 'de' },
    ],
  });
  expect(created.statusCode, created.body).toBe(201);
  const tripId = created.json().id as string;
  createdTripIds.push(tripId);
  const proposalId = (await call('lena', 'GET', `/api/trips/${tripId}`)).json().trip.proposals[0].id;
  expect((await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId })).statusCode).toBe(
    204,
  );
  expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`)).statusCode).toBe(204);
  return tripId;
}

async function offersOf(tripId: string, persona = 'lena') {
  const res = await call(persona, 'GET', `/api/trips/${tripId}/offers`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as {
    offers: {
      id: string;
      accommodation: { name: string };
      totalCents: number;
      perPersonCents: number;
      inBudget: boolean;
    }[];
    suggestedBudgetCents: number | null;
  };
}

async function detail(persona: string, tripId: string) {
  const res = await call(persona, 'GET', `/api/trips/${tripId}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().trip;
}

async function chooseCheapest(tripId: string) {
  const [cheapest] = (await offersOf(tripId)).offers;
  const res = await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest!.id}/choose`);
  expect(res.statusCode, res.body).toBe(204);
  return cheapest!;
}

beforeAll(async () => {
  db = testDb();
  partners = new MockPartnerGateway({ clock });
  app = await testApp(db, { clock, partners });
  worker = testOutboxWorker(db, partners, clock);
  for (const persona of ['lena', 'sofia', 'mia', 'mara']) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  now = START;
  Object.assign(partners.faults, { ...NO_FAULTS, soldOut: [] });
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await db.auditLogEntry.deleteMany({ where: { tripId: null, entityId: { in: createdTripIds } } });
  await db.traveler.deleteMany({ where: { email: { startsWith: 'gast-' } } });
  await app.close();
  await db.$disconnect();
});

describe('Angebote vergleichen (Aufgabe 5)', () => {
  it('liefert den Katalog sortiert nach Preis pro Person, mit Budgetprüfung', async () => {
    const tripId = await tripAtCompareOffers();
    const { offers, suggestedBudgetCents } = await offersOf(tripId);

    expect(offers.map((o) => o.accommodation.name)).toEqual([
      'Hostel Altona',
      'Pension Elbblick',
      'Hotel Hafenblick',
    ]);
    expect(offers[0]).toMatchObject({ totalCents: 46_000, perPersonCents: 11_500, inBudget: true });
    expect(offers[1]).toMatchObject({ perPersonCents: 12_600, inBudget: false });
    expect(suggestedBudgetCents).toBeNull();
    expect((await detail('lena', tripId)).currentStep).toMatchObject({
      key: 'compareOffers',
      lane: 'organizer',
    });
  });

  it('schlägt ein höheres Budget vor, wenn nichts passt (Maske 2)', async () => {
    const tripId = await tripAtCompareOffers(10_000);
    const { offers, suggestedBudgetCents } = await offersOf(tripId);
    expect(offers.every((o) => !o.inBudget)).toBe(true);
    expect(suggestedBudgetCents).toBe(12_000);
  });

  it('Rechte: Mitreisende sehen keine Angebotsliste, Außenstehende nichts, Backoffice liest ohne Provision', async () => {
    const tripId = await tripAtCompareOffers();
    expect((await call('sofia', 'GET', `/api/trips/${tripId}/offers`)).statusCode).toBe(403);
    expect((await call('mia', 'GET', `/api/trips/${tripId}/offers`)).statusCode).toBe(404);

    const staff = await call('mara', 'GET', `/api/trips/${tripId}/offers`);
    expect(staff.statusCode).toBe(200);
    expect(staff.body).not.toMatch(/commission/i);

    expect((await call('sofia', 'POST', `/api/trips/${tripId}/offers/refresh`)).statusCode).toBe(403);
    expect((await call('mara', 'POST', `/api/trips/${tripId}/offers/refresh`)).statusCode).toBe(403);
    const [offer] = (await offersOf(tripId)).offers;
    expect((await call('sofia', 'POST', `/api/trips/${tripId}/offers/${offer!.id}/choose`)).statusCode).toBe(
      403,
    );
    expect((await call('mara', 'POST', `/api/trips/${tripId}/offers/${offer!.id}/choose`)).statusCode).toBe(
      403,
    );
    expect((await call('mia', 'POST', `/api/trips/${tripId}/offers/${offer!.id}/choose`)).statusCode).toBe(
      404,
    );
  });

  it('vor „Reiseplan steht“ gibt es keine Angebote (409)', async () => {
    const created = await call('lena', 'POST', '/api/trips', {
      title: 'Testreise Angebote',
      destination: 'Hamburg',
      proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
      voteEndsAt: '2027-01-20T18:00:00+01:00',
      budgetPerPersonCents: 12_000,
      participants: [{ name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' }],
    });
    const tripId = created.json().id as string;
    createdTripIds.push(tripId);
    expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`)).statusCode).toBe(409);
  });
});

describe('Angebot wählen – Gateway „Preislich in Ordnung?“ = Ja', () => {
  it('Preisgarantie abgelaufen, über Budget, ausgebucht, veraltet → 409 mit Code', async () => {
    const tripId = await tripAtCompareOffers();
    const { offers } = await offersOf(tripId);
    const choose = (offerId: string) => call('lena', 'POST', `/api/trips/${tripId}/offers/${offerId}/choose`);

    expect((await choose(offers[1]!.id)).json().code).toBe('offerOverBudget');

    partners.faults.soldOut = ['Hostel Altona'];
    expect((await choose(offers[0]!.id)).json().code).toBe('offerSoldOut');
    partners.faults.soldOut = [];

    now = new Date(START.getTime() + 31 * 60_000);
    const expired = await choose(offers[0]!.id);
    expect(expired.statusCode).toBe(409);
    expect(expired.json().code).toBe('offerExpired');

    await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`);
    const fresh = (await offersOf(tripId)).offers[0]!;
    await call('lena', 'POST', `/api/trips/${tripId}/participants`, {
      name: 'Mia Bauer',
      email: 'mia.bauer@example.org',
      language: 'de',
    });
    expect((await choose(fresh.id)).json().code).toBe('offerOutdated');
  });

  it('startet die Buchungen: Prozess bei „Zahlung abwickeln“, Aufträge in der Outbox, Gruppe fest', async () => {
    const tripId = await tripAtCompareOffers();
    const chosen = await chooseCheapest(tripId);

    const instance = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(instance.activeSteps).toContain('Sub_ZahlungAbwickeln');
    const outbox = await db.outboxMessage.findMany({ where: { tripId }, orderBy: { type: 'asc' } });
    expect(outbox.map((m) => m.type)).toEqual([
      'reserveAccommodation',
      'reserveTrainTickets',
      'sendPaymentLinks',
    ]);

    // Mitreisende sehen das gewählte Angebot (⁸)
    const sofia = await detail('sofia', tripId);
    expect(sofia.chosenOffer).toMatchObject({
      id: chosen.id,
      chosen: true,
      train: 'ICE 512',
      departureTime: '14:12',
    });
    expect(sofia.status).toBe('PLAN_FIXED');

    // kein zweites Angebot, keine Änderung der Gruppe mehr (A22)
    expect((await call('lena', 'POST', `/api/trips/${tripId}/offers/${chosen.id}/choose`)).statusCode).toBe(
      409,
    );
    const invite = await call('lena', 'POST', `/api/trips/${tripId}/participants`, {
      name: 'Mia Bauer',
      email: 'mia.bauer@example.org',
      language: 'de',
    });
    expect(invite.statusCode).toBe(409);
  });
});

describe('Buchungen über die Outbox (Aufgaben 6 und 7)', () => {
  it('reserviert Unterkunft und Bahn; Mitreisende sehen Status und Ticket, keine Beträge (¹⁰)', async () => {
    const tripId = await tripAtCompareOffers();
    await chooseCheapest(tripId);
    expect(await worker.runDue()).toBeGreaterThanOrEqual(2);

    const lena = await detail('lena', tripId);
    expect(lena.bookings).toEqual([
      expect.objectContaining({
        kind: 'ACCOMMODATION',
        status: 'RESERVED',
        partnerName: 'Hostel Altona',
        amountCents: 22_800,
      }),
      expect.objectContaining({
        kind: 'RAIL',
        status: 'RESERVED',
        partnerName: 'Nordbahn',
        amountCents: 23_200,
      }),
    ]);
    const sofia = await detail('sofia', tripId);
    expect(sofia.bookings[1].ticket).toMatch(/ICE 512 · 4 Plätze/);
    expect(sofia.bookings.every((b: object) => !('amountCents' in b))).toBe(true);
    expect(sofia.history.map((h: { action: string }) => h.action)).toContain('booking.reserved');

    // Zahlungslinks folgen in Scheibe 4: der Auftrag wartet
    const payment = await db.outboxMessage.findFirstOrThrow({ where: { tripId, type: 'sendPaymentLinks' } });
    expect(payment.status).toBe('WAITING');
  });

  it('ist idempotent: ein weiterer Lauf reserviert nichts doppelt', async () => {
    const tripId = await tripAtCompareOffers();
    await chooseCheapest(tripId);
    await worker.runDue();
    const reservations = partners.reservationCount;

    // Auftrag künstlich erneut fällig machen – Buchung existiert schon, Partner wird nicht erneut gefragt
    await db.outboxMessage.updateMany({
      where: { tripId, type: 'reserveAccommodation' },
      data: { status: 'WAITING' },
    });
    await worker.runDue();
    expect(partners.reservationCount).toBe(reservations);
    expect(await db.booking.count({ where: { tripId } })).toBe(2);
  });

  it('Partner lehnt ab → Buchung „Fehlgeschlagen“', async () => {
    const tripId = await tripAtCompareOffers();
    await chooseCheapest(tripId);
    partners.faults.accommodation = 'reject';
    await worker.runDue();
    const booking = await db.booking.findFirstOrThrow({ where: { tripId, kind: 'ACCOMMODATION' } });
    expect(booking).toMatchObject({ status: 'FAILED', failureReason: 'Keine Kapazität mehr frei' });
  });

  it('Partner nicht erreichbar → Wiederholung mit Wartezeit, nach 5 Versuchen „Fehlgeschlagen“ (A12)', async () => {
    const tripId = await tripAtCompareOffers();
    await chooseCheapest(tripId);
    partners.faults.rail = 'unavailable';
    await worker.runDue();

    let message = await db.outboxMessage.findFirstOrThrow({ where: { tripId, type: 'reserveTrainTickets' } });
    expect(message).toMatchObject({
      status: 'WAITING',
      attempts: 1,
      lastError: 'Nordbahn ist nicht erreichbar',
    });
    expect(message.nextAttemptAt.getTime()).toBe(now.getTime() + backoffMs(1));

    // vor Ablauf der Wartezeit passiert nichts
    await worker.runDue();
    expect((await db.outboxMessage.findUniqueOrThrow({ where: { id: message.id } })).attempts).toBe(1);

    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt += 1) {
      now = new Date(now.getTime() + backoffMs(attempt - 1));
      await worker.runDue();
    }
    message = await db.outboxMessage.findUniqueOrThrow({ where: { id: message.id } });
    expect(message).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS });

    // intern im Verlauf sichtbar, für Kund:innen nicht
    const staff = await detail('mara', tripId);
    expect(staff.history.map((h: { action: string }) => h.action)).toContain('outbox.failed');
    const lena = await detail('lena', tripId);
    expect(lena.history.map((h: { action: string }) => h.action)).not.toContain('outbox.failed');
  });
});

describe('Budget erhöhen – Gateway „Preislich in Ordnung?“ = Nein (A9)', () => {
  it('zurück zu Aufgabe 5 mit höherem Budget; danach passt das Angebot', async () => {
    const tripId = await tripAtCompareOffers(10_000);
    const before = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });

    const lower = await call('lena', 'POST', `/api/trips/${tripId}/budget`, { budgetPerPersonCents: 9_000 });
    expect(lower.statusCode).toBe(400);
    expect(lower.json().issues[0].message).toBe('budgetNotHigher');
    expect(
      (await call('sofia', 'POST', `/api/trips/${tripId}/budget`, { budgetPerPersonCents: 12_000 }))
        .statusCode,
    ).toBe(403);

    expect(
      (await call('lena', 'POST', `/api/trips/${tripId}/budget`, { budgetPerPersonCents: 12_000 }))
        .statusCode,
    ).toBe(204);
    const after = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(after.activeSteps).toEqual(['Task_5_AngeboteVergleichen']);
    expect(after.version).toBe(before.version + 1);

    const { offers, suggestedBudgetCents } = await offersOf(tripId);
    expect(offers[0]!.inBudget).toBe(true);
    expect(suggestedBudgetCents).toBeNull();
    expect((await detail('lena', tripId)).budgetPerPersonCents).toBe(12_000);
  });
});
