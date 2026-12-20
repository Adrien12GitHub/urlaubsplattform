import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { loginAs, testApp, testDb } from './helpers.ts';

/**
 * Kundenansicht Reise · Teilnahme · Terminabstimmung über die API (inject), inkl. Negativtests je Rolle.
 * Die Uhr ist fest, damit „Abstimmung läuft/ist beendet“ deterministisch ist.
 */
const START = new Date('2027-01-10T12:00:00Z');
let now = START;

let db: Db;
let app: FastifyInstance;
const cookies: Record<string, string> = {};
const createdTripIds: string[] = [];

const tripBody = (overrides: Record<string, unknown> = {}) => ({
  title: 'Testreise Hamburg',
  destination: 'Hamburg',
  proposals: [
    { startDate: '2027-02-05', endDate: '2027-02-07' },
    { startDate: '2027-02-12', endDate: '2027-02-14' },
  ],
  voteEndsAt: '2027-01-20T18:00:00+01:00',
  budgetPerPersonCents: 12_000,
  participants: [
    { name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' },
    { name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' },
    { name: 'Gast Person', email: `gast-${randomUUID()}@example.org`, language: 'de' },
  ],
  ...overrides,
});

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

async function createTrip(overrides: Record<string, unknown> = {}): Promise<string> {
  const res = await call('lena', 'POST', '/api/trips', tripBody(overrides));
  expect(res.statusCode, res.body).toBe(201);
  const { id } = res.json() as { id: string };
  createdTripIds.push(id);
  return id;
}

async function detail(persona: string, tripId: string) {
  const res = await call(persona, 'GET', `/api/trips/${tripId}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json().trip;
}

beforeAll(async () => {
  db = testDb();
  app = await testApp(db, { clock: () => now });
  for (const persona of ['lena', 'sofia', 'jonas', 'mia', 'mara', 'katrin']) {
    cookies[persona] = await loginAs(app, persona);
  }
});

beforeEach(() => {
  now = START;
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await db.traveler.deleteMany({ where: { email: { startsWith: 'gast-' } } });
  await app.close();
  await db.$disconnect();
});

describe('Reise anlegen', () => {
  it('legt Reise, Teilnahmen, Vorschläge und Prozess an', async () => {
    const tripId = await createTrip();
    const trip = await detail('lena', tripId);

    expect(trip).toMatchObject({
      title: 'Testreise Hamburg',
      status: 'PLANNING',
      myRole: 'ORGANIZER',
      participantCount: 4,
      voteRunning: true,
      currentStep: { key: 'vote', lane: 'group' },
      departureDate: null,
    });
    expect(trip.number).toBeGreaterThanOrEqual(2041);
    expect(trip.proposals).toHaveLength(2);
    expect(trip.participants[0]).toMatchObject({ name: 'Lena Hoffmann', role: 'ORGANIZER', isMe: true });
    expect(trip.history[0]).toMatchObject({ action: 'trip.created', actorName: 'Lena Hoffmann' });

    const instance = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(instance.activeSteps).toEqual(['Task_1_ReisedatumAuswaehlen']);
  });

  it('meldet Fehler am Feld als Übersetzungsschlüssel', async () => {
    const res = await call('lena', 'POST', '/api/trips', tripBody({ title: 'X', participants: [] }));
    expect(res.statusCode).toBe(400);
    const paths = res.json().issues.map((i: { path: string; message: string }) => `${i.path}:${i.message}`);
    expect(paths).toEqual(expect.arrayContaining(['title:titleLength', 'participants:participantsRequired']));
  });

  it('lehnt die eigene E-Mail als weitere Teilnehmende ab', async () => {
    const res = await call(
      'lena',
      'POST',
      '/api/trips',
      tripBody({ participants: [{ name: 'Lena', email: 'LENA.hoffmann@example.org', language: 'de' }] }),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0]).toMatchObject({ path: 'participants.0.email', message: 'emailDuplicate' });
  });

  it('Backoffice kann keine Reise anlegen und hat keine Kundenliste', async () => {
    expect((await call('mara', 'POST', '/api/trips', tripBody())).statusCode).toBe(403);
    expect((await call('mara', 'GET', '/api/trips')).statusCode).toBe(403);
  });

  it('ohne Anmeldung: 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/trips' });
    expect(res.statusCode).toBe(401);
  });
});

describe('Sichtbarkeit (Fußnoten ¹ ²)', () => {
  it('Mitreisende sehen die Reise, Außenstehende bekommen 404', async () => {
    const tripId = await createTrip();
    const sofiaList = (await call('sofia', 'GET', '/api/trips')).json().trips;
    expect(sofiaList.find((t: { id: string }) => t.id === tripId)).toMatchObject({ myRole: 'TRAVELER' });

    expect((await call('mia', 'GET', `/api/trips/${tripId}`)).statusCode).toBe(404);
    const miaList = (await call('mia', 'GET', '/api/trips')).json().trips;
    expect(miaList.map((t: { id: string }) => t.id)).not.toContain(tripId);
  });

  it('Antworten enthalten keine E-Mail-Adressen, von Mitreisenden nur Namen', async () => {
    const tripId = await createTrip();
    const res = await call('sofia', 'GET', `/api/trips/${tripId}`);
    expect(res.body).not.toContain('@');
    expect(Object.keys(res.json().trip.participants[0]).sort()).toEqual(['id', 'isMe', 'name', 'role']);
  });

  it('Backoffice liest die Reise, aber keine Terminvorschläge', async () => {
    const tripId = await createTrip();
    const trip = await detail('katrin', tripId);
    expect(trip.proposals).toBeNull();
    expect(trip.myRole).toBeNull();
  });

  it('unbekannte und ungültige IDs: 404', async () => {
    expect((await call('lena', 'GET', `/api/trips/${randomUUID()}`)).statusCode).toBe(404);
    expect((await call('lena', 'GET', '/api/trips/kein-uuid')).statusCode).toBe(404);
  });
});

describe('Terminabstimmung (Fußnote ⁷)', () => {
  it('Zusage ist idempotent und lässt sich zurücknehmen', async () => {
    const tripId = await createTrip();
    const [first] = (await detail('sofia', tripId)).proposals;
    const url = `/api/trips/${tripId}/proposals/${first.id}/vote`;

    expect((await call('sofia', 'PUT', url)).statusCode).toBe(204);
    expect((await call('sofia', 'PUT', url)).statusCode).toBe(204);
    let trip = await detail('sofia', tripId);
    expect(trip.proposals[0]).toMatchObject({ yesVotes: 1, votedByMe: true });
    expect(trip.history.filter((h: { action: string }) => h.action === 'vote.cast')).toHaveLength(1);

    expect((await call('sofia', 'DELETE', url)).statusCode).toBe(204);
    trip = await detail('sofia', tripId);
    expect(trip.proposals[0]).toMatchObject({ yesVotes: 0, votedByMe: false });
  });

  it('eigene Vorschläge anlegen und löschen; fremde nur die Organisatorin', async () => {
    const tripId = await createTrip();
    const add = await call('sofia', 'POST', `/api/trips/${tripId}/proposals`, {
      startDate: '2027-02-19',
      endDate: '2027-02-21',
    });
    expect(add.statusCode, add.body).toBe(201);
    const sofias = (await detail('sofia', tripId)).proposals.find(
      (p: { startDate: string }) => p.startDate === '2027-02-19',
    );

    expect((await call('jonas', 'DELETE', `/api/trips/${tripId}/proposals/${sofias.id}`)).statusCode).toBe(
      403,
    );
    expect((await call('sofia', 'DELETE', `/api/trips/${tripId}/proposals/${sofias.id}`)).statusCode).toBe(
      204,
    );
  });

  it('prüft Zeiträume und Duplikate serverseitig', async () => {
    const tripId = await createTrip();
    const past = await call('sofia', 'POST', `/api/trips/${tripId}/proposals`, {
      startDate: '2027-01-05',
      endDate: '2027-01-07',
    });
    expect(past.statusCode).toBe(400);
    expect(past.json().issues[0].message).toBe('datePast');

    const duplicate = await call('sofia', 'POST', `/api/trips/${tripId}/proposals`, {
      startDate: '2027-02-05',
      endDate: '2027-02-07',
    });
    expect(duplicate.json().issues[0].message).toBe('proposalDuplicate');
  });

  it('nach Abstimmungsende: keine Stimmen und Vorschläge mehr (409)', async () => {
    const tripId = await createTrip();
    const [first] = (await detail('sofia', tripId)).proposals;
    now = new Date('2027-01-21T12:00:00Z');

    expect((await call('sofia', 'PUT', `/api/trips/${tripId}/proposals/${first.id}/vote`)).statusCode).toBe(
      409,
    );
    const add = await call('sofia', 'POST', `/api/trips/${tripId}/proposals`, {
      startDate: '2027-03-05',
      endDate: '2027-03-07',
    });
    expect(add.statusCode).toBe(409);
    expect((await detail('sofia', tripId)).voteRunning).toBe(false);
  });

  it('Backoffice und Außenstehende stimmen nicht ab', async () => {
    const tripId = await createTrip();
    const [first] = (await detail('lena', tripId)).proposals;
    const url = `/api/trips/${tripId}/proposals/${first.id}/vote`;
    expect((await call('mara', 'PUT', url)).statusCode).toBe(403);
    expect((await call('mia', 'PUT', url)).statusCode).toBe(404);
  });

  it('Aktivitäten sammelt die ganze Gruppe', async () => {
    const tripId = await createTrip();
    const res = await call('jonas', 'POST', `/api/trips/${tripId}/activities`, { text: 'Hafenrundfahrt' });
    expect(res.statusCode).toBe(201);
    expect((await detail('lena', tripId)).activities).toEqual(['Hafenrundfahrt']);
  });
});

describe('Abstimmung schließen – Gateway „Sind alle zufrieden?“ (A8)', () => {
  it('Ja: Termin wird Hin-/Rückreise, Reise „Reiseplan steht“, Prozess bei Aufgabe 5', async () => {
    const tripId = await createTrip();
    const [first] = (await detail('lena', tripId)).proposals;

    expect(
      (await call('sofia', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: first.id })).statusCode,
    ).toBe(403);
    const res = await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: first.id });
    expect(res.statusCode, res.body).toBe(204);

    const trip = await detail('sofia', tripId);
    expect(trip).toMatchObject({
      status: 'PLAN_FIXED',
      departureDate: '2027-02-05',
      returnDate: '2027-02-07',
      voteRunning: false,
      currentStep: { key: 'compareOffers', lane: 'organizer' },
    });
    const actions = trip.history.map((h: { action: string }) => h.action);
    expect(actions).toEqual(expect.arrayContaining(['vote.closed', 'trip.statusChanged']));

    // danach: Stimmen gesperrt, zweites Schließen ungültig
    expect((await call('sofia', 'PUT', `/api/trips/${tripId}/proposals/${first.id}/vote`)).statusCode).toBe(
      409,
    );
    expect(
      (await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: first.id })).statusCode,
    ).toBe(409);
  });

  it('Vorschlag einer anderen Reise: 404', async () => {
    const tripA = await createTrip();
    const tripB = await createTrip();
    const [foreign] = (await detail('lena', tripB)).proposals;
    const res = await call('lena', 'POST', `/api/trips/${tripA}/vote/close`, { proposalId: foreign.id });
    expect(res.statusCode).toBe(404);
  });

  it('Nein: nach Ablauf neu öffnen – neue Runde, Prozess wieder bei Aufgabe 1', async () => {
    const tripId = await createTrip();
    const before = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });

    const body = { voteEndsAt: '2027-01-30T18:00:00+01:00' };
    expect((await call('lena', 'POST', `/api/trips/${tripId}/vote/reopen`, body)).statusCode).toBe(409); // läuft noch

    now = new Date('2027-01-21T12:00:00Z');
    expect((await call('sofia', 'POST', `/api/trips/${tripId}/vote/reopen`, body)).statusCode).toBe(403);
    const res = await call('lena', 'POST', `/api/trips/${tripId}/vote/reopen`, body);
    expect(res.statusCode, res.body).toBe(204);

    const trip = await detail('lena', tripId);
    expect(trip).toMatchObject({ status: 'PLANNING', voteRunning: true, currentStep: { key: 'vote' } });
    const after = await db.processInstance.findUniqueOrThrow({ where: { businessKey: tripId } });
    expect(after.activeSteps).toEqual(['Task_1_ReisedatumAuswaehlen']);
    expect(after.version).toBe(before.version + 1);
  });

  it('neues Abstimmungsende muss vor dem frühesten Termin liegen', async () => {
    const tripId = await createTrip();
    now = new Date('2027-01-21T12:00:00Z');
    const res = await call('lena', 'POST', `/api/trips/${tripId}/vote/reopen`, {
      voteEndsAt: '2027-02-06T10:00:00+01:00',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues[0].message).toBe('beforeVoteEnd');
  });
});

describe('Teilnahme (Fußnote ⁶)', () => {
  it('einladen, doppelt einladen, austreten, entfernen, Mindestgröße', async () => {
    const tripId = await createTrip({
      participants: [
        { name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' },
        { name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' },
      ],
    });
    const invite = { name: 'Mia Bauer', email: 'mia.bauer@example.org', language: 'de' };
    expect((await call('sofia', 'POST', `/api/trips/${tripId}/participants`, invite)).statusCode).toBe(403);
    expect((await call('lena', 'POST', `/api/trips/${tripId}/participants`, invite)).statusCode).toBe(201);
    const duplicate = await call('lena', 'POST', `/api/trips/${tripId}/participants`, invite);
    expect(duplicate.json().issues[0].message).toBe('emailDuplicate');

    // Mia sieht die Reise jetzt; Sofía stimmt ab und tritt aus – ihre Stimme zählt nicht mehr
    let trip = await detail('mia', tripId);
    const [first] = trip.proposals;
    await call('sofia', 'PUT', `/api/trips/${tripId}/proposals/${first.id}/vote`);
    const sofia = (await detail('sofia', tripId)).participants.find((p: { isMe: boolean }) => p.isMe);
    expect((await call('sofia', 'DELETE', `/api/trips/${tripId}/participants/${sofia.id}`)).statusCode).toBe(
      204,
    );
    expect((await call('sofia', 'GET', `/api/trips/${tripId}`)).statusCode).toBe(404);
    trip = await detail('lena', tripId);
    expect(trip.proposals[0].yesVotes).toBe(0);

    // Organisatorin kann nicht austreten
    const lena = trip.participants.find((p: { isMe: boolean }) => p.isMe);
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}/participants/${lena.id}`)).statusCode).toBe(
      403,
    );

    // Jonas entfernen geht noch, danach wäre die Mindestgröße von 2 unterschritten
    const jonas = trip.participants.find((p: { name: string }) => p.name === 'Jonas Keller');
    const mia = trip.participants.find((p: { name: string }) => p.name === 'Mia Bauer');
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}/participants/${jonas.id}`)).statusCode).toBe(
      204,
    );
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}/participants/${mia.id}`)).statusCode).toBe(
      409,
    );
  });
});

describe('Reise löschen (Fußnote ⁵)', () => {
  it('nur die Organisatorin, nur „In Planung“; Prozess wird mit gelöscht', async () => {
    const tripId = await createTrip();
    expect((await call('sofia', 'DELETE', `/api/trips/${tripId}`)).statusCode).toBe(403);
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}`)).statusCode).toBe(204);
    expect((await call('lena', 'GET', `/api/trips/${tripId}`)).statusCode).toBe(404);
    expect(await db.processInstance.findUnique({ where: { businessKey: tripId } })).toBeNull();
  });

  it('nach „Reiseplan steht“ nicht mehr', async () => {
    const tripId = await createTrip();
    const [first] = (await detail('lena', tripId)).proposals;
    await call('lena', 'POST', `/api/trips/${tripId}/vote/close`, { proposalId: first.id });
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}`)).statusCode).toBe(409);
  });
});
