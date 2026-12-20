import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { EffectHandler } from '../process/process-runner.ts';

/** Speichert jede Service- und Sendeaufgabe als Auftrag – in der Transaktion des Prozesszustands. */
export const storeEffectsInOutbox: EffectHandler = async (tx, businessKey, effects) => {
  for (const effect of effects) {
    await tx.outboxMessage.create({
      data: {
        tripId: businessKey,
        type: effect.task,
        payload: { elementId: effect.elementId },
        idempotencyKey: `${businessKey}:${effect.task}:${randomUUID()}`,
      },
    });
  }
};

export interface OutboxJob {
  id: string;
  tripId: string | null;
  type: string;
  payload: Prisma.JsonValue;
  idempotencyKey: string;
  attempts: number;
}

/** Fachliche Folge eines endgültig gescheiterten Auftrags (z. B. Fall anlegen), in derselben Transaktion */
export type FinalFailureHandler = (tx: Prisma.TransactionClient, job: OutboxJob) => Promise<void>;

/** Führt einen Auftrag aus. Wirft er, wird später wiederholt; fachliche Absagen sind kein Fehler. */
export type OutboxHandler = (job: OutboxJob) => Promise<void>;

export const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 10_000;
const MAX_BACKOFF_MS = 10 * 60_000;
/** Solange gilt ein Auftrag als „in Arbeit“; stirbt der Prozess, holt ihn danach ein anderer Lauf ab. */
const LEASE_MS = 60_000;
const BATCH_SIZE = 20;

export function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** (attempts - 1), MAX_BACKOFF_MS);
}

/**
 * Arbeitet fällige Outbox-Aufträge ab: Auftrag beanspruchen (optimistisch über `attempts`), Handler ausführen,
 * Ergebnis speichern. Nach MAX_ATTEMPTS Fehlversuchen ist der Auftrag „Fehlgeschlagen“ und steht im AuditLog.
 * Aufträge ohne Handler (z. B. „Treffpunkt an alle senden“, bis er umgesetzt ist) bleiben wartend.
 */
export class OutboxWorker {
  readonly #db: Db;
  readonly #handlers: Readonly<Record<string, OutboxHandler>>;
  readonly #clock: () => Date;
  readonly #onFinalFailure: FinalFailureHandler | undefined;

  constructor(options: {
    db: Db;
    handlers: Record<string, OutboxHandler>;
    clock?: () => Date;
    onFinalFailure?: FinalFailureHandler;
  }) {
    this.#db = options.db;
    this.#handlers = options.handlers;
    this.#clock = options.clock ?? (() => new Date());
    this.#onFinalFailure = options.onFinalFailure;
  }

  /** Bearbeitet alle fälligen Aufträge; liefert die Anzahl der Versuche. */
  async runDue(): Promise<number> {
    const due = await this.#db.outboxMessage.findMany({
      where: {
        status: 'WAITING',
        type: { in: Object.keys(this.#handlers) },
        nextAttemptAt: { lte: this.#clock() },
      },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });
    let processed = 0;
    for (const message of due) {
      if (await this.#process(message)) processed += 1;
    }
    return processed;
  }

  async #process(message: OutboxJob): Promise<boolean> {
    const now = this.#clock();
    const { count } = await this.#db.outboxMessage.updateMany({
      where: { id: message.id, status: 'WAITING', attempts: message.attempts },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (count === 0) return false; // ein anderer Lauf war schneller
    const attempts = message.attempts + 1;
    const handler = this.#handlers[message.type];
    if (!handler) return false;

    try {
      await handler({ ...message, attempts });
      await this.#db.outboxMessage.update({
        where: { id: message.id },
        data: { status: 'SENT', sentAt: this.#clock(), lastError: null },
      });
    } catch (error) {
      await this.#recordFailure(message, attempts, error);
    }
    return true;
  }

  async #recordFailure(message: OutboxJob, attempts: number, error: unknown) {
    // Nur die Fehlermeldung, keine Nutzdaten – Logs und Datenbank bleiben frei von personenbezogenen Daten.
    const lastError = error instanceof Error ? error.message.slice(0, 200) : 'Unbekannter Fehler';
    if (attempts < MAX_ATTEMPTS) {
      await this.#db.outboxMessage.update({
        where: { id: message.id },
        data: { lastError, nextAttemptAt: new Date(this.#clock().getTime() + backoffMs(attempts)) },
      });
      return;
    }
    await this.#db.$transaction(async (tx) => {
      await tx.outboxMessage.update({ where: { id: message.id }, data: { status: 'FAILED', lastError } });
      await appendAudit(tx, {
        tripId: message.tripId,
        actor: { accountId: null, displayName: 'Plattform' },
        actorRole: 'PLATFORM',
        action: 'outbox.failed',
        entityType: 'OutboxMessage',
        entityId: message.id,
        details: { type: message.type, attempts },
      });
      await this.#onFinalFailure?.(tx, message);
    });
  }
}

/** Startet den Worker im Hintergrund; liefert eine Stopp-Funktion für das Herunterfahren. */
export function startOutboxWorker(
  worker: OutboxWorker,
  log: FastifyBaseLogger,
  intervalMs = 2_000,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await worker.runDue();
    } catch (error) {
      log.error({ err: error }, 'Outbox-Lauf fehlgeschlagen');
    } finally {
      running = false;
    }
  };
  const handle = setInterval(() => void tick(), intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}
