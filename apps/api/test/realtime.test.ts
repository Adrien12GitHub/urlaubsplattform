import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appendAudit } from '../src/audit/audit-log.ts';
import type { Db } from '../src/db.ts';
import { startChangeListener } from '../src/realtime/change-listener.ts';
import { RealtimeHub } from '../src/realtime/realtime-hub.ts';
import { loginAs, testApp, testDb } from './helpers.ts';

/** Echtzeit über den ganzen Weg: AuditLog → NOTIFY beim Commit → LISTEN → Rechtefilter → SSE */
type Persona = 'lena' | 'sofia' | 'jonas' | 'mara' | 'katrin';
let db: Db;
let app: FastifyInstance;
let stopListener: () => Promise<void>;
let baseUrl: string;
const cookies = {} as Record<Persona, string>;
const createdTripIds: string[] = [];
const log = { error: vi.fn() };

interface Stream {
  received: string[];
  raw: () => string;
  close: () => void;
  ended: Promise<void>;
}
const streams: Stream[] = [];

async function open(persona: Persona): Promise<Stream> {
  const abort = new AbortController();
  const res = await fetch(`${baseUrl}/api/events`, {
    headers: { cookie: cookies[persona] },
    signal: abort.signal,
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  let text = '';
  const received: string[] = [];
  const ended = (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of res.body!) {
        text += decoder.decode(chunk, { stream: true });
        received.splice(
          0,
          received.length,
          ...[...text.matchAll(/event: changed\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]!).tripId),
        );
      }
    } catch {
      // vom Test geschlossen
    }
  })();
  const stream = { received, raw: () => text, close: () => abort.abort(), ended };
  streams.push(stream);
  await vi.waitFor(() => expect(text).toContain('event: ready'));
  return stream;
}

const call = (persona: Persona, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: { cookie: cookies[persona] }, ...(payload && { payload }) });

async function createTrip(): Promise<string> {
  const created = await call('lena', 'POST', '/api/trips', {
    title: 'Testreise Echtzeit',
    destination: 'Hamburg',
    proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
    voteEndsAt: '2027-01-20T18:00:00+01:00',
    budgetPerPersonCents: 12_000,
    participants: [
      { name: 'Sofía Martínez', email: 'sofia.martinez@example.org', language: 'en' },
      { name: 'Mia Bauer', email: 'mia.bauer@example.org', language: 'de' },
    ],
  });
  const id = created.json().id as string;
  createdTripIds.push(id);
  return id;
}

const arrives = (stream: Stream, tripId: string) =>
  vi.waitFor(() => expect(stream.received).toContain(tripId), { timeout: 3_000 });

beforeAll(async () => {
  db = testDb();
  const realtime = new RealtimeHub(db);
  app = await testApp(db, { realtime });
  baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  stopListener = await startChangeListener(process.env['TEST_DATABASE_URL']!, realtime, log);
  for (const persona of ['lena', 'sofia', 'jonas', 'mara', 'katrin'] as const) {
    cookies[persona] = await loginAs(app, persona);
  }
});

afterAll(async () => {
  await db.trip.deleteMany({ where: { id: { in: createdTripIds } } });
  await db.processInstance.deleteMany({ where: { businessKey: { in: createdTripIds } } });
  await app.close();
  await stopListener();
  await db.$disconnect();
});

describe('Server-Sent Events', () => {
  it('ohne Anmeldung kein Strom', async () => {
    expect((await fetch(`${baseUrl}/api/events`)).status).toBe(401);
  });

  it('Teilnehmende und Backoffice erfahren von der Änderung, Fremde nicht – und nur die Reise-ID', async () => {
    const [sofia, jonas, katrin] = await Promise.all([open('sofia'), open('jonas'), open('katrin')]);
    const tripId = await createTrip();
    await arrives(sofia, tripId);
    await arrives(katrin, tripId);
    expect(jonas.received).toEqual([]);
    expect(sofia.raw()).not.toMatch(/Lena|Testreise|@/);
  });

  it('interne Aktionen melden sich nur im Backoffice', async () => {
    const tripId = await createTrip();
    const [sofia, mara] = await Promise.all([open('sofia'), open('mara')]);
    const entry = {
      tripId,
      actor: { accountId: null, displayName: 'Test' },
      actorRole: 'BOOKING_STAFF',
      entityType: 'SupportCase',
      entityId: tripId,
    };
    await db.$transaction((tx) => appendAudit(tx, { ...entry, action: 'case.noteAdded' }));
    await arrives(mara, tripId);
    expect(sofia.received).toEqual([]);
  });

  it('nichts bei Rollback', async () => {
    const tripId = await createTrip();
    const mara = await open('mara');
    await expect(
      db.$transaction(async (tx) => {
        await appendAudit(tx, {
          tripId,
          actor: { accountId: null, displayName: 'Test' },
          actorRole: 'PLATFORM',
          action: 'vote.cast',
          entityType: 'Trip',
          entityId: tripId,
        });
        throw new Error('zurückrollen');
      }),
    ).rejects.toThrow('zurückrollen');
    // Eine spätere Änderung kommt an, die zurückgerollte war nicht dabei.
    const later = await createTrip();
    await arrives(mara, later);
    expect(mara.received).not.toContain(tripId);
  });

  it('wer entfernt wird oder wessen Reise gelöscht wird, erfährt es noch', async () => {
    const tripId = await createTrip();
    const { participants } = (await call('lena', 'GET', `/api/trips/${tripId}`)).json().trip;
    const sofiasId = participants.find((p: { name: string }) => p.name === 'Sofía Martínez').id;
    const removed = await open('sofia');
    expect((await call('lena', 'DELETE', `/api/trips/${tripId}/participants/${sofiasId}`)).statusCode).toBe(
      204,
    );
    await arrives(removed, tripId);

    const second = await createTrip();
    const deleted = await open('sofia');
    expect((await call('lena', 'DELETE', `/api/trips/${second}`)).statusCode).toBe(204);
    await arrives(deleted, second);
  });

  it('nach Abbruch der Datenbankverbindung: neu verbinden und alle Ansichten neu laden lassen', async () => {
    const mara = await open('mara');
    await db.$executeRaw`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query LIKE 'LISTEN%'`;
    await vi.waitFor(() => expect(mara.received).toContain(null), { timeout: 8_000 });
    const tripId = await createTrip();
    await arrives(mara, tripId);
  }, 15_000);

  it('offene Ströme blockieren das Herunterfahren nicht', async () => {
    const other = await testApp(db);
    const url = await other.listen({ port: 0, host: '127.0.0.1' });
    const res = await fetch(`${url}/api/events`, { headers: { cookie: cookies.mara } });
    const body = res.text();
    await other.close();
    expect(await body).toContain('event: ready');
  });
});
