import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { closeDueDepartures } from '../src/meeting-point/departure.ts';
import { MemoryMailer } from '../src/notifications/mailer.ts';
import type { OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPartnerGateway } from '../src/partners/partner-gateway.ts';
import type { ProcessRunner } from '../src/process/process-runner.ts';
import { loginAs, testApp, testDb, testOutboxWorker, testPaymentProvider, testRunner } from './helpers.ts';

/** Aufgaben 8 und 9: Treffpunkt festlegen, an alle senden, lesen, abfahren – bis „Alle sitzen im Zug“ */
type Persona = 'lena' | 'sofia' | 'jonas' | 'mara' | 'katrin';
const TASK_8 = 'Task_8_TreffpunktFestlegen';
const TASK_9 = 'Task_9_AmBahnhofTreffen';
/** Abreise 5. Februar 2027, ICE 512 um 14:12 Uhr (Winterzeit) */
const DEPARTURE = new Date('2027-02-05T13:12:00Z');
const INPUT = {
  place: 'Augsburg Hbf, Haupteingang',
  time: '13:50',
  message: 'Bringt gute Laune mit!',
  reminderMinutes: 60,
};

let db: Db;
let app: FastifyInstance;
let demoApp: FastifyInstance;
let runner: ProcessRunner;
let worker: OutboxWorker;
/** Vorgestellte Uhr; null = echte Zeit */
let now: Date | null = null;
const mailer = new MemoryMailer();
const cookies = {} as Record<Persona, string>;
const createdTripIds: string[] = [];

const call = (
  persona: Persona,
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  payload?: object,
  target = app,
) => target.inject({ method, url, headers: { cookie: cookies[persona] }, ...(payload && { payload }) });

const detail = async (persona: Persona, tripId: string) =>
  (await call(persona, 'GET', `/api/trips/${tripId}`)).json().trip;
const setPoint = (persona: Persona, tripId: string, input: object = INPUT) =>
  call(persona, 'PUT', `/api/trips/${tripId}/meeting-point`, input);
const confirm = (persona: Persona, tripId: string, revision = 1) =>
  call(persona, 'POST', `/api/trips/${tripId}/meeting-point/read`, { revision });
const activeSteps = async (tripId: string) =>
  (await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } })).activeSteps;
const auditCount = (tripId: string, action: string) => db.auditLogEntry.count({ where: { tripId, action } });

async function settle() {
  for (let round = 0; round < 6 && (await worker.runDue()) > 0; round += 1);
}

/** Lena und Sofía haben bezahlt, die Reise ist gebucht: Aufgabe 8 ist dran */
async function bookedTrip(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Treffpunkt',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents: 12_000,
    participants: [{ name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' }],
  });
  expect(created.statusCode, created.body).toBe(201);
  const tripId = created.json().id as string;
  createdTripIds.push(tripId);
  await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, {
    proposalId: (await detail('lena', tripId)).proposals[0].id,
  });
  await call('lena', 'POST', `/api/trips/${tripId}/offers/refresh`);
  const [cheapest] = (await call('lena', 'GET', `/api/trips/${tripId}/offers`)).json().offers;
  await call('lena', 'POST', `/api/trips/${tripId}/offers/${cheapest.id}/choose`);
  await settle();
  for (const persona of ['lena', 'sofia'] as const) {
    const { payUrl } = (await detail(persona, tripId)).myPayment;
    await app.inject({
      method: 'POST',
      url: `/mock/payments/links/${payUrl.split('/pay/')[1]}/pay`,
      payload: { method: 'PAYPAL' },
    });
  }
  await settle();
  expect(await activeSteps(tripId)).toEqual([TASK_8]);
  mailer.sent.length = 0;
  return tripId;
}

beforeAll(async () => {
  db = testDb();
  const payments = testPaymentProvider(db);
  const partners = new MockPartnerGateway();
  const clock = () => now ?? new Date();
  app = await testApp(db, { paymentProvider: payments, partners, clock });
  demoApp = await testApp(db, { paymentProvider: payments, partners, clock, demoMode: true });
  worker = testOutboxWorker(db, partners, { payments, mailer, clock });
  runner = await testRunner(db);
  for (const persona of ['lena', 'sofia', 'jonas', 'mara', 'katrin'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  now = null;
});

// Nach jedem Test: Sonst würden Erinnerungen früherer Reisen fällig, sobald ein Test die Uhr vorstellt.
afterEach(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  createdTripIds.length = 0;
});

afterAll(async () => {
  await app.close();
  await demoApp.close();
  await db.$disconnect();
});

describe('Aufgabe 8: Treffpunkt festlegen und an alle senden', () => {
  it('schließt die Aufgabe ab und verschickt je Person eine Nachricht in ihrer Sprache', async () => {
    const tripId = await bookedTrip();
    const res = await setPoint('lena', tripId);
    expect(res.statusCode, res.body).toBe(204);
    expect(await activeSteps(tripId)).toEqual([TASK_9]);
    await settle();

    expect(mailer.sent).toHaveLength(2);
    const toSofia = mailer.sent.find((m) => m.to.startsWith('sofia'))!;
    expect(toSofia.subject).toContain('Meeting point for “Testreise Treffpunkt”: 13:50');
    expect(toSofia.text).toContain('Friday');
    expect(toSofia.text).toContain('Message from the organiser: Bringt gute Laune mit!');
    expect(toSofia.text).toMatch(/ICE 512, Augsburg Hbf 14:12 to Hamburg Hbf, platform 4/);
    expect(mailer.sent.find((m) => m.to.startsWith('lena'))!.text).toContain('Wann: Freitag, 5. Februar');

    const trip = await detail('sofia', tripId);
    expect(trip.meetingPoint).toMatchObject({ ...INPUT, revision: 1, readByMe: false });
    expect(trip.history[0]).toMatchObject({ action: 'meetingPoint.sent' });
  });

  it('prüft die Eingaben: Treffzeit vor der Abfahrt', async () => {
    const tripId = await bookedTrip();
    for (const [change, path, message] of [
      [{ time: '14:12' }, 'time', 'meetingTimeAfterDeparture'],
      [{ time: '25:00' }, 'time', 'meetingTimeInvalid'],
      [{ place: '' }, 'place', 'meetingPlaceLength'],
    ] as const) {
      const res = await setPoint('lena', tripId, { ...INPUT, ...change });
      expect(res.statusCode).toBe(400);
      expect(res.json().issues).toEqual([{ path, message }]);
    }
    expect(await activeSteps(tripId)).toEqual([TASK_8]);
  });

  it('darf nur die Organisatorin – Mitreisende 403, Fremde 404, Backoffice 403, ohne Anmeldung 401', async () => {
    const tripId = await bookedTrip();
    expect((await setPoint('sofia', tripId)).statusCode).toBe(403);
    expect((await setPoint('jonas', tripId)).statusCode).toBe(404);
    expect((await setPoint('mara', tripId)).statusCode).toBe(403);
    expect((await setPoint('katrin', tripId)).statusCode).toBe(403);
    const anonymous = await app.inject({
      method: 'PUT',
      url: `/api/trips/${tripId}/meeting-point`,
      payload: INPUT,
    });
    expect(anonymous.statusCode).toBe(401);
    expect(await activeSteps(tripId)).toEqual([TASK_8]);
  });

  it('nicht vor „Reise gebucht“ und nicht nach der Abfahrt', async () => {
    const tripId = await bookedTrip();
    now = DEPARTURE;
    expect((await setPoint('lena', tripId)).statusCode).toBe(409);

    now = null;
    await db.trip.update({ where: { id: tripId }, data: { status: 'PLAN_FIXED' } });
    expect((await setPoint('lena', tripId)).statusCode).toBe(409);
  });

  it('gleichzeitiges Absenden verschickt nur eine Fassung', async () => {
    const tripId = await bookedTrip();
    const results = await Promise.all([setPoint('lena', tripId), setPoint('lena', tripId)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    await settle();
    expect(mailer.sent).toHaveLength(2);
    expect(await auditCount(tripId, 'meetingPoint.sent')).toBe(1);
  });
});

describe('Gelesen', () => {
  it('jede Person bestätigt für sich; nur Organisation und Backoffice sehen, wer fehlt', async () => {
    const tripId = await bookedTrip();
    expect((await confirm('sofia', tripId)).statusCode).toBe(409); // noch nichts verschickt
    await setPoint('lena', tripId);

    const readers = async (persona: Persona) => (await detail(persona, tripId)).meetingPoint.readers;
    expect(await readers('lena')).toEqual([
      { name: 'Lena Hoffmann', isMe: true, read: true },
      { name: 'Sofía Martínez', isMe: false, read: false },
    ]);
    expect(await readers('mara')).toHaveLength(2);
    expect(await readers('sofia')).toBeNull();

    expect((await confirm('jonas', tripId)).statusCode).toBe(404);
    expect((await confirm('mara', tripId)).statusCode).toBe(403);
    expect((await confirm('sofia', tripId)).statusCode).toBe(204);
    expect((await confirm('sofia', tripId)).statusCode).toBe(204);
    expect(await auditCount(tripId, 'meetingPoint.read')).toBe(1);
    expect((await readers('lena'))[1].read).toBe(true);
    // Mitreisende erfahren auch aus dem Verlauf nicht, wer gelesen hat.
    const actions = (await detail('sofia', tripId)).history.map((h: { action: string }) => h.action);
    expect(actions).not.toContain('meetingPoint.read');
  });

  it('nach einer Änderung geht die neue Fassung an alle, „gelesen“ beginnt von vorn', async () => {
    const tripId = await bookedTrip();
    await setPoint('lena', tripId);
    await settle();
    await confirm('sofia', tripId);
    mailer.sent.length = 0;

    const changed = await setPoint('lena', tripId, { ...INPUT, time: '13:40', reminderMinutes: null });
    expect(changed.statusCode, changed.body).toBe(204);
    expect((await confirm('sofia', tripId, 1)).json()).toMatchObject({ code: 'meetingPointChanged' });
    const { meetingPoint } = await detail('sofia', tripId);
    expect(meetingPoint).toMatchObject({ time: '13:40', revision: 2, readByMe: false });
    await settle();
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([
      'lena.hoffmann@example.org',
      'sofia.martinez@example.org',
    ]);
    expect(await activeSteps(tripId)).toEqual([TASK_9]);

    // Die Erinnerung der ersten Fassung ist überholt und geht nicht mehr raus.
    mailer.sent.length = 0;
    now = new Date('2027-02-05T12:00:00Z');
    await settle();
    expect(mailer.sent).toHaveLength(0);
  });
});

describe('Erinnerung', () => {
  it('geht zum gewählten Zeitpunkt einmal an jede Person', async () => {
    const tripId = await bookedTrip();
    await setPoint('lena', tripId);
    await settle();
    mailer.sent.length = 0;

    now = new Date('2027-02-05T11:49:00Z'); // 12:49 Uhr, Treffen 13:50 Uhr
    await settle();
    expect(mailer.sent).toHaveLength(0);
    now = new Date('2027-02-05T11:51:00Z');
    await settle();
    await settle();
    expect(mailer.sent.map((m) => m.subject.split(':')[0]).sort()).toEqual(['Erinnerung', 'Reminder']);
  });
});

describe('Aufgabe 9: Abfahrt', () => {
  it('die Plattform schließt sie zur Abfahrtszeit: Alle sitzen im Zug, Prozess beendet', async () => {
    const tripId = await bookedTrip();
    await setPoint('lena', tripId);
    const due = (at: Date) => closeDueDepartures({ db, runner, now: at });

    expect(await due(new Date(DEPARTURE.getTime() - 1_000))).not.toContain(tripId);
    expect((await detail('sofia', tripId)).status).toBe('BOOKED');
    expect(await due(DEPARTURE)).toContain(tripId);
    expect(await due(DEPARTURE)).not.toContain(tripId);

    const trip = await detail('sofia', tripId);
    expect(trip).toMatchObject({ status: 'ALL_ABOARD', currentStep: null });
    const instance = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(instance.completed).toBe(true);
    expect(await db.processStepLog.count({ where: { instanceId: instance.id, leftAt: null } })).toBe(0);
  });

  it('auch ohne Treffpunkt endet die Reise nicht in der Schwebe – und es geht keine Nachricht raus', async () => {
    const tripId = await bookedTrip();
    expect(await closeDueDepartures({ db, runner, now: DEPARTURE })).toContain(tripId);
    await settle();
    expect((await detail('lena', tripId)).status).toBe('ALL_ABOARD');
    expect(mailer.sent).toHaveLength(0);
  });

  it('„Abfahrt simulieren“ gibt es nur im Demo-Modus und nur für die Organisatorin', async () => {
    const tripId = await bookedTrip();
    await setPoint('lena', tripId);
    const url = `/api/trips/${tripId}/departure/simulate`;
    expect((await call('lena', 'POST', url)).statusCode).toBe(404);
    expect((await detail('lena', tripId)).can['departure.simulate']).toBe(false);

    expect((await call('sofia', 'POST', url, undefined, demoApp)).statusCode).toBe(403);
    expect((await call('jonas', 'POST', url, undefined, demoApp)).statusCode).toBe(404);
    expect((await call('lena', 'POST', url, undefined, demoApp)).statusCode).toBe(204);
    expect((await detail('lena', tripId)).status).toBe('ALL_ABOARD');
    expect((await call('lena', 'POST', url, undefined, demoApp)).statusCode).toBe(409);
  });
});
