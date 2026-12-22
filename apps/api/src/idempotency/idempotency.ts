import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readSessionAccountId } from '../auth/session.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { isUniqueViolation } from '../prisma-errors.ts';

/**
 * Header `Idempotency-Key` für schreibende Kommandos (docs/07-systeme.md): Die erste Anfrage mit einem Schlüssel wird
 * ausgeführt und ihre Antwort gespeichert; jede Wiederholung bekommt dieselbe Antwort und ändert nichts. Der Schlüssel
 * gilt je Konto. Anmelden und Abmelden sind ausgenommen, der Zahlungs-Webhook hat eigene Schlüssel.
 */
const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;
const WRITING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Danach gilt eine Anfrage ohne Antwort als abgebrochen (Serverabsturz) und darf wiederholt werden. */
const LEASE_MS = 60_000;
const KEEP_MS = 24 * 60 * 60_000;

interface Claim {
  accountId: string;
  key: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    idempotencyClaim: Claim | null;
  }
}

const applies = (request: FastifyRequest) =>
  WRITING_METHODS.has(request.method) &&
  request.url.startsWith('/api/') &&
  !request.url.startsWith('/api/auth/');

const fingerprintOf = (request: FastifyRequest) =>
  createHash('sha256')
    .update(`${request.method} ${request.url}\n${JSON.stringify(request.body ?? null)}`)
    .digest('hex');

export function registerIdempotency(app: FastifyInstance, options: { db: Db; clock?: () => Date }): void {
  const { db } = options;
  const clock = options.clock ?? (() => new Date());
  app.decorateRequest('idempotencyClaim', null);

  app.addHook('preHandler', async (request, reply) => {
    const key = request.headers['idempotency-key'];
    if (key === undefined || !applies(request)) return;
    if (typeof key !== 'string' || !KEY_FORMAT.test(key)) {
      throw new HttpError(400, 'Idempotency-Key: 8 bis 100 Zeichen (Buchstaben, Ziffern, _ und -)');
    }
    const accountId = readSessionAccountId(request);
    if (!accountId) return; // Die Route antwortet mit 401.

    const id = { accountId, key };
    const fingerprint = fingerprintOf(request);
    const now = clock();
    try {
      await db.idempotencyRecord.create({ data: { ...id, fingerprint, lockedAt: now } });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const earlier = await db.idempotencyRecord.findUnique({ where: { accountId_key: id } });
      if (!earlier) throw new HttpError(409, 'Die Anfrage läuft noch', 'requestInProgress');
      if (earlier.fingerprint !== fingerprint) {
        throw new HttpError(422, 'Dieser Idempotency-Key gehört zu einer anderen Anfrage');
      }
      if (earlier.statusCode !== null) {
        reply.header('idempotency-replayed', 'true').status(earlier.statusCode);
        if (earlier.body === null) return reply.send();
        return reply.type('application/json; charset=utf-8').send(earlier.body);
      }
      const { count } = await db.idempotencyRecord.updateMany({
        where: {
          ...id,
          statusCode: null,
          lockedAt: { equals: earlier.lockedAt, lt: new Date(now.getTime() - LEASE_MS) },
        },
        data: { lockedAt: now },
      });
      if (count === 0) throw new HttpError(409, 'Die Anfrage läuft noch', 'requestInProgress');
    }
    request.idempotencyClaim = id;
  });

  app.addHook('onSend', async (request, reply, payload) => {
    const claim = request.idempotencyClaim;
    if (!claim) return payload;
    request.idempotencyClaim = null;
    try {
      if (reply.statusCode >= 500) {
        // Technischer Fehler: nichts merken, eine Wiederholung soll es wirklich noch einmal versuchen.
        await db.idempotencyRecord.deleteMany({ where: claim });
      } else {
        await db.idempotencyRecord.updateMany({
          where: claim,
          data: {
            statusCode: reply.statusCode,
            body: typeof payload === 'string' && payload ? payload : null,
          },
        });
      }
    } catch (error) {
      // Das Kommando selbst ist erledigt; seine Antwort darf daran nicht scheitern.
      request.log.error({ err: error }, 'Idempotenz-Eintrag nicht gespeichert');
    }
    return payload;
  });
}

/** Einträge älter als 24 Stunden löschen */
export async function deleteExpiredIdempotencyRecords(db: Db, now: Date): Promise<number> {
  const { count } = await db.idempotencyRecord.deleteMany({
    where: { lockedAt: { lt: new Date(now.getTime() - KEEP_MS) } },
  });
  return count;
}
