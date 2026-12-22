import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BookingAgent } from '../src/agent/booking-agent.ts';
import { requireActorByLogin } from '../src/auth/actor.ts';
import type { Db } from '../src/db.ts';
import { MemoryMailer } from '../src/notifications/mailer.ts';
import type { OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPartnerGateway, NO_FAULTS } from '../src/partners/partner-gateway.ts';
import { loginAs, testAgent, testApp, testDb, testOutboxWorker, testPaymentProvider } from './helpers.ts';

/**
 * Scheibe 6: Der Buchungs-Agent erinnert, schlägt vor, wiederholt und übergibt. Jede Aktion läuft durch die Policy,
 * steht unter seinem Namen im AuditLog und ist idempotent – ein zweiter Lauf ändert nichts.
 */
type Persona = 'lena' | 'sofia' | 'mara' | 'katrin';
const HOUR = 3_600_000;
const TASK_10 = 'Task_10_FehlgeschlageneBuchungKlaeren';

let db: Db;
let app: FastifyInstance;
let agent: BookingAgent;
let worker: OutboxWorker;
/** Vorgestellte Uhr für Agent und Outbox */
let offset = 0;
const clock = () => new Date(Date.now() + offset);
const partners = new MockPartnerGateway();
const mailer = new MemoryMailer();
const cookies = {} as Record<Persona, string>;
const createdTripIds: string[] = [];

const call = (persona: Persona, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    headers: { cookie: cookies[persona] },
    ...(payload !== undefined && { payload: payload as object }),
  });

async function settle() {
  for (let round = 0; round < 5 && (await worker.runDue()) > 0; round += 1);
}

/** Lena und Sofía, Angebot gewählt, Zahlungslinks verschickt */
async function tripAwaitingPayment(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Agent',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents: 12_000,
    participants: [{ name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' }],
  });
  expect(created.statusCode, created.body).toBe(201);
  const tripId = created.json().id as string;
  createdTripIds.push(tripId);
  const { proposals } = (await call('lena', 'GET', `/api/trips/${tripId}`)).json().trip;
  await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: proposals[0].id });
  await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`);
  const [cheapest] = (await call('lena', 'GET', `/api/trips/${tripId}/offers`)).json().offers;
  const chosen = await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest.id}/choose`);
  expect(chosen.statusCode, chosen.body).toBe(204);
  await settle();
  mailer.sent.length = 0;
  return tripId;
}

async function pay(persona: 'lena' | 'sofia', tripId: string, method: 'CARD' | 'PAYPAL') {
  const { payUrl } = (await call(persona, 'GET', `/api/trips/${tripId}`)).json().trip.myPayment;
  const res = await app.inject({
    method: 'POST',
    url: `/mock/payments/links/${payUrl.split('/pay/')[1]}/pay`,
    payload: { method },
  });
  return res.json().outcome as string;
}

const sofiasPayment = (tripId: string) =>
  db.payment.findFirstOrThrow({ where: { tripId, traveler: { name: 'Sofía Martínez' } } });
const caseOf = (tripId: string) => db.supportCase.findFirstOrThrow({ where: { tripId } });
const activeSteps = async (tripId: string) =>
  (await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } })).activeSteps;
const auditOf = (tripId: string, action: string) =>
  db.auditLogEntry.findMany({ where: { tripId, action, actorRole: 'PLATFORM_AGENT' } });

async function reportedDecline() {
  const tripId = await tripAwaitingPayment();
  expect(await pay('lena', tripId, 'PAYPAL')).toBe('succeeded');
  expect(await pay('sofia', tripId, 'CARD')).toBe('declined');
  const reported = await call('sofia', 'POST', `/api/trips/${tripId}/problems`, {
    problem: 'My card was declined',
  });
  expect(reported.statusCode).toBe(201);
  return { tripId, caseId: (await caseOf(tripId)).id };
}

const caseView = async (persona: Persona, caseId: string) =>
  (await call(persona, 'GET', `/api/cases/${caseId}`)).json().case;

beforeAll(async () => {
  db = testDb();
  const payments = testPaymentProvider(db);
  app = await testApp(db, { paymentProvider: payments, partners });
  worker = testOutboxWorker(db, partners, { payments, mailer, clock });
  agent = await testAgent(db, clock);
  for (const persona of ['lena', 'sofia', 'mara', 'katrin'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  offset = 0;
  Object.assign(partners.faults, { ...NO_FAULTS, soldOut: [] });
  mailer.sent.length = 0;
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await app.close();
  await db.$disconnect();
});

describe('Erinnerung (Agent handelt selbst)', () => {
  it('nach 24 Std. einmal je Link, in der Sprache der Person, nur an Offene', async () => {
    const tripId = await tripAwaitingPayment();
    await pay('lena', tripId, 'PAYPAL');
    expect(await agent.run({ tripId })).toEqual([]);

    offset = 24 * HOUR + 60_000;
    expect(await agent.run({ tripId })).toHaveLength(1);
    expect(await agent.run({ tripId })).toEqual([]);
    await settle();
    expect(mailer.sent).toEqual([
      expect.objectContaining({
        to: 'sofia.martinez@example.org',
        subject: expect.stringMatching(/^Reminder/),
      }),
    ]);
    const [entry, ...more] = await auditOf(tripId, 'payment.reminded');
    expect(more).toEqual([]);
    expect(entry).toMatchObject({ actorName: 'Buchungs-Agent' });
    // Erinnern unterbricht den Prozess nicht
    expect(await activeSteps(tripId)).toContain('Sub_ZahlungAbwickeln');
  });

  it('verschickt nichts, wenn die Person inzwischen bezahlt hat', async () => {
    const tripId = await tripAwaitingPayment();
    await pay('lena', tripId, 'PAYPAL');
    offset = 25 * HOUR;
    await agent.run({ tripId });
    await pay('sofia', tripId, 'PAYPAL');
    await settle();
    expect(mailer.sent).toEqual([]);
  });
});

describe('Vorschlag „Zahlungslink neu senden (EN)“ (ein Mensch bestätigt)', () => {
  it('erscheint im Fall, ändert allein nichts; Mara übernimmt, Sofía zahlt → Reise gebucht', async () => {
    const { tripId, caseId } = await reportedDecline();
    const before = await sofiasPayment(tripId);
    expect(await agent.run({ tripId })).toHaveLength(1);
    expect(await agent.run({ tripId })).toEqual([]);
    expect(await sofiasPayment(tripId)).toMatchObject({
      status: 'DECLINED',
      providerLinkId: before.providerLinkId,
    });
    expect(await auditOf(tripId, 'agent.suggested')).toHaveLength(1);

    const view = await caseView('mara', caseId);
    expect(view.suggestions).toEqual([{ id: expect.any(String), name: 'Sofía Martínez', language: 'en' }]);
    expect(view.can.acceptSuggestion).toBe(true);

    // Leitung liest nur, Kund:innen gar nicht; der Vorschlag gehört zu genau diesem Fall
    const accept = `/api/cases/${caseId}/suggestions/${view.suggestions[0].id}/accept`;
    expect((await caseView('katrin', caseId)).can.acceptSuggestion).toBe(false);
    expect((await call('katrin', 'POST', accept)).statusCode).toBe(403);
    expect((await call('sofia', 'POST', accept)).statusCode).toBe(403);
    const wrongCase = accept.replace(caseId, '00000000-0000-4000-8000-000000000000');
    expect((await call('mara', 'POST', wrongCase)).statusCode).toBe(404);

    // Doppelklick: genau ein neuer Link, eine E-Mail
    const clicks = await Promise.all([call('mara', 'POST', accept), call('mara', 'POST', accept)]);
    expect(clicks.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    expect((await call('mara', 'POST', accept)).json().code).toBe('suggestionOutdated');
    await settle();
    expect(mailer.sent.map((m) => m.to)).toEqual(['sofia.martinez@example.org']);
    expect((await caseView('mara', caseId)).suggestions).toEqual([]);
    const renewed = await db.auditLogEntry.findMany({ where: { tripId, action: 'payment.linkRenewed' } });
    expect(renewed.map((e) => e.actorName)).toEqual(['Mara Klein']);

    expect(await pay('sofia', tripId, 'PAYPAL')).toBe('succeeded');
    expect((await db.trip.findUniqueOrThrow({ where: { id: tripId } })).status).toBe('BOOKED');
    expect((await caseOf(tripId)).status).toBe('RESOLVED');
  });

  it('verschwindet, sobald Mara den Link selbst neu sendet; nach erneuter Ablehnung kommt ein neuer', async () => {
    const { tripId, caseId } = await reportedDecline();
    await agent.run({ tripId });
    const [outdated] = (await caseView('mara', caseId)).suggestions;
    const payment = await sofiasPayment(tripId);
    await call('mara', 'POST', `/api/cases/${caseId}/payments/${payment.id}/resend`, {});
    expect((await caseView('mara', caseId)).suggestions).toEqual([]);
    const accept = await call('mara', 'POST', `/api/cases/${caseId}/suggestions/${outdated.id}/accept`);
    expect(accept.statusCode).toBe(409);

    expect(await pay('sofia', tripId, 'CARD')).toBe('declined');
    expect(await agent.run({ tripId })).toHaveLength(1);
    expect((await caseView('mara', caseId)).suggestions).toHaveLength(1);
  });

  it('Kund:innen sehen vom Vorschlag nichts', async () => {
    const { tripId } = await reportedDecline();
    await agent.run({ tripId });
    for (const persona of ['lena', 'sofia'] as const) {
      const { body } = await call(persona, 'GET', `/api/trips/${tripId}`);
      expect(body).not.toMatch(/suggest|Buchungs-Agent/i);
    }
  });
});

describe('Übergabe an das Buchungsmanagement', () => {
  it('Ablehnung bleibt 24 Std. liegen → Fall, Aufgabe 10, danach der Vorschlag', async () => {
    const tripId = await tripAwaitingPayment();
    await pay('lena', tripId, 'PAYPAL');
    await pay('sofia', tripId, 'CARD');
    expect(await agent.run({ tripId })).toEqual([]);

    offset = 25 * HOUR;
    expect(await agent.run({ tripId })).toEqual([expect.stringMatching(/^agent:handover:payment:/)]);
    expect(await activeSteps(tripId)).toEqual([TASK_10]);
    const supportCase = await caseOf(tripId);
    expect(supportCase).toMatchObject({ source: 'AGENT_HANDOVER', status: 'OPEN' });
    expect(supportCase.problem).toContain('1 von 2 Anteilen bezahlt');
    expect(supportCase.problem).not.toContain('Sofía');

    expect(await agent.run({ tripId })).toEqual([expect.stringMatching(/^agent:suggest:/)]);
    expect(await agent.run({ tripId })).toEqual([]);
    expect(await db.supportCase.count({ where: { tripId } })).toBe(1);
  });

  it('Reservierung läuft bald ab → Fall noch vor der 48-Std.-Frist', async () => {
    const tripId = await tripAwaitingPayment();
    offset = 46.5 * HOUR;
    expect(await agent.run({ tripId })).toContain(`agent:handover:reservation:${tripId}`);
    expect((await caseOf(tripId)).problem).toMatch(/^Die Reservierung läuft bald ab/);
    expect(await activeSteps(tripId)).toEqual([TASK_10]);
  });

  it('gleichzeitige Läufe eröffnen nur einen Fall', async () => {
    const tripId = await tripAwaitingPayment();
    await pay('sofia', tripId, 'CARD');
    offset = 25 * HOUR;
    await Promise.all([agent.run({ tripId }), agent.run({ tripId })]);
    expect(await db.supportCase.count({ where: { tripId } })).toBe(1);
  });
});

describe('Partner nicht erreichbar: einmal wiederholen', () => {
  async function failedJob() {
    partners.faults.rail = 'unavailable';
    const tripId = await tripAwaitingPayment();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      offset += HOUR / 2;
      await worker.runDue();
    }
    expect(await caseOf(tripId)).toMatchObject({ source: 'PARTNER_UNREACHABLE', status: 'OPEN' });
    await agent.run({ tripId });
    expect((await caseOf(tripId)).status).toBe('RETRYING');
    return tripId;
  }

  it('gelingt: Bahn reserviert, Fall erledigt', async () => {
    const tripId = await failedJob();
    Object.assign(partners.faults, { ...NO_FAULTS, soldOut: [] });
    await settle();
    await agent.run({ tripId });
    expect((await caseOf(tripId)).status).toBe('RESOLVED');
    expect(await db.booking.count({ where: { tripId, kind: 'RAIL', status: 'RESERVED' } })).toBe(1);
    expect(await auditOf(tripId, 'case.resolved')).toHaveLength(1);
  });

  it('scheitert erneut: derselbe Fall geht an das Team, keine dritte Runde', async () => {
    const tripId = await failedJob();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      offset += HOUR / 2;
      await worker.runDue();
    }
    expect((await caseOf(tripId)).status).toBe('OPEN');
    expect(await db.supportCase.count({ where: { tripId } })).toBe(1);
    expect(await db.auditLogEntry.count({ where: { tripId, action: 'case.handedOver' } })).toBe(1);
    await agent.run({ tripId });
    expect((await caseOf(tripId)).status).toBe('OPEN');
    expect(await auditOf(tripId, 'case.retried')).toHaveLength(1);
  });
});

describe('Policy und Idempotenz auf Kommandoebene', () => {
  it('fremdes Konto darf Agentenaktionen nicht auslösen', async () => {
    const tripId = await tripAwaitingPayment();
    const payment = await sofiasPayment(tripId);
    const mara = await requireActorByLogin(db, 'mara');
    const command = { kind: 'remind', paymentId: payment.id, key: `test:${payment.id}` } as const;
    await expect(agent.execute(mara, tripId, command)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('derselbe Schlüssel zweimal: der zweite Aufruf ändert nichts', async () => {
    const tripId = await tripAwaitingPayment();
    const payment = await sofiasPayment(tripId);
    const actor = await requireActorByLogin(db, 'agent');
    const command = { kind: 'remind', paymentId: payment.id, key: `test:${payment.id}` } as const;
    await agent.execute(actor, tripId, command);
    await expect(agent.execute(actor, tripId, command)).rejects.toThrow();
    expect(await db.outboxMessage.count({ where: { tripId, type: 'email.paymentReminder' } })).toBe(1);
    expect(await auditOf(tripId, 'payment.reminded')).toHaveLength(1);
  });
});
