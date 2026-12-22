import {
  caseStatusMachine,
  decideAgentRequest,
  planAgentCommands,
  type AgentCommand,
  type AgentTripFacts,
  type HandOverReason,
} from '@urlaub/domain';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit, type AuditEntry } from '../audit/audit-log.ts';
import { requireActorByLogin, type RequestActor } from '../auth/actor.ts';
import { openCase, openCaseInProcess, PAYMENT_SUBPROCESS } from '../cases/case-records.ts';
import type { CaseService } from '../cases/case-service.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { HttpError } from '../http-error.ts';
import { PAYMENT_REMINDER_MAIL } from '../payments/payment-links.ts';
import { isUniqueViolation } from '../prisma-errors.ts';
import {
  ProcessConflictError,
  ProcessStepNotActiveError,
  type ProcessRunner,
} from '../process/process-runner.ts';
import { actorRef, assertAllowed } from '../trips/trip-access.ts';

const AGENT_LOGIN = 'agent';

const tripInclude = {
  payments: true,
  bookings: { where: { status: 'RESERVED' as const } },
  cases: { include: { outboxMessage: { select: { id: true, status: true } } } },
};
type AgentTrip = Prisma.TripGetPayload<{ include: typeof tripInclude }>;

/**
 * Buchungs-Agent (Plattform): regelbasiert, ohne LLM. Er liest den Stand der Reisen, leitet aus den Regeln in
 * packages/domain Aktionen ab und führt sie mit eigenem Konto aus. Für jede Aktion gilt: Policy prüfen, ändern und
 * protokollieren in einer Transaktion – der Idempotenz-Schlüssel im AuditLog lässt sie nur einmal zu.
 */
export class BookingAgent {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #cases: CaseService;
  readonly #clock: () => Date;

  constructor(options: { db: Db; runner: ProcessRunner; cases: CaseService; clock?: () => Date }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#cases = options.cases;
    this.#clock = options.clock ?? (() => new Date());
  }

  /** Prüft alle laufenden Reisen (oder nur eine) und liefert die Schlüssel der ausgeführten Aktionen. */
  async run(options: { tripId?: string; log?: FastifyBaseLogger } = {}): Promise<string[]> {
    const actor = await requireActorByLogin(this.#db, AGENT_LOGIN);
    const trips = await this.#db.trip.findMany({
      where: {
        ...(options.tripId && { id: options.tripId }),
        OR: [
          { status: 'PLAN_FIXED', payments: { some: { status: { not: 'PAID' } } } },
          { cases: { some: { status: { not: 'RESOLVED' }, outboxMessageId: { not: null } } } },
        ],
      },
      include: tripInclude,
    });

    const executed: string[] = [];
    for (const trip of trips) {
      const facts = await this.#facts(trip);
      const planned = planAgentCommands(facts, this.#clock());
      const done = await this.#alreadyDone(planned);
      for (const command of planned) {
        if (done.has(command.key)) continue;
        try {
          await this.execute(actor, trip.id, command);
          executed.push(command.key);
        } catch (error) {
          if (isExpected(error)) {
            options.log?.info({ tripId: trip.id, rule: command.kind }, 'Agentenaktion nicht mehr nötig');
          } else {
            options.log?.error(
              { err: error, tripId: trip.id, rule: command.kind },
              'Agentenaktion gescheitert',
            );
          }
        }
      }
    }
    return executed;
  }

  /** Führt genau eine Aktion aus. Ein zweiter Aufruf mit demselben Schlüssel scheitert, ohne etwas zu ändern. */
  async execute(actor: RequestActor, tripId: string, command: AgentCommand): Promise<void> {
    switch (command.kind) {
      case 'remind':
        return this.#remind(actor, tripId, command.paymentId, command.key);
      case 'handOver':
        return this.#handOver(actor, tripId, command.reason, command.key);
      case 'suggestResend':
        return this.#suggestResend(actor, tripId, command);
      case 'retryJob':
        return this.#retryJob(actor, tripId, command.caseId, command.key);
      case 'resolveRetried':
        return this.#cases.resolve(actor, command.caseId, command.key);
    }
  }

  /** Erinnerung in den Postausgang; ist inzwischen bezahlt, verschickt der Handler nichts mehr. */
  async #remind(actor: RequestActor, tripId: string, paymentId: string, key: string): Promise<void> {
    const payment = await this.#db.payment.findFirst({ where: { id: paymentId, tripId } });
    if (!payment) throw new HttpError(404, 'Zahlung nicht gefunden');
    assertAllowed(decideAgentRequest(actor, { action: 'payment.remind', paymentStatus: payment.status }));
    await this.#db.$transaction(async (tx) => {
      await tx.outboxMessage.create({
        data: { tripId, type: PAYMENT_REMINDER_MAIL, payload: { paymentId }, idempotencyKey: key },
      });
      await appendAudit(tx, audit(actor, tripId, 'payment.reminded', 'Payment', paymentId, key));
    });
  }

  /** Übergabe an das Buchungsmanagement: Fall eröffnen, „Zahlung abwickeln“ unterbrechen → Aufgabe 10 */
  async #handOver(actor: RequestActor, tripId: string, reason: HandOverReason, key: string): Promise<void> {
    const [instance, hasOpenCase, payments] = await Promise.all([
      this.#db.processInstance.findUnique({ where: { businessKey: tripId } }),
      this.#db.supportCase.count({ where: { tripId, status: { not: 'RESOLVED' } } }),
      this.#db.payment.findMany({ where: { tripId }, select: { status: true } }),
    ]);
    assertAllowed(
      decideAgentRequest(actor, {
        action: 'case.handOver',
        inPaymentPhase: instance?.activeSteps.includes(PAYMENT_SUBPROCESS) ?? false,
        hasOpenCase: hasOpenCase > 0,
      }),
    );
    const paid = payments.filter((p) => p.status === 'PAID').length;
    const progress = `${paid} von ${payments.length} Anteilen bezahlt`;
    await openCaseInProcess(this.#db, this.#runner, tripId, async (tx) => {
      await openCase(tx, {
        tripId,
        source: 'AGENT_HANDOVER',
        problem:
          reason === 'paymentDeclined'
            ? `Eine Zahlung ist abgelehnt und seit dem Zahlungslink sind 24 Std. vergangen: ${progress}`
            : `Die Reservierung läuft bald ab: ${progress}`,
        actor: actorRef(actor),
        actorRole: 'PLATFORM_AGENT',
        idempotencyKey: key,
      });
    });
  }

  /** Nur ein Vorschlag im Fall – den neuen Zahlungslink löst ein Mensch mit „Übernehmen“ aus. */
  async #suggestResend(
    actor: RequestActor,
    tripId: string,
    command: Extract<AgentCommand, { kind: 'suggestResend' }>,
  ): Promise<void> {
    const [supportCase, payment] = await Promise.all([
      this.#db.supportCase.findFirst({ where: { id: command.caseId, tripId } }),
      this.#db.payment.findFirst({
        where: { id: command.paymentId, tripId, providerLinkId: command.linkId },
      }),
    ]);
    if (!supportCase || !payment) throw new HttpError(404, 'Fall oder Zahlung nicht gefunden');
    assertAllowed(
      decideAgentRequest(actor, {
        action: 'case.suggest',
        caseStatus: supportCase.status,
        paymentStatus: payment.status,
      }),
    );
    await this.#db.$transaction(async (tx) => {
      const suggestion = await tx.agentSuggestion.create({
        data: { caseId: supportCase.id, paymentId: payment.id, providerLinkId: command.linkId },
      });
      await appendAudit(
        tx,
        audit(actor, tripId, 'agent.suggested', 'AgentSuggestion', suggestion.id, command.key),
      );
    });
  }

  /** Gescheiterten Partner-Auftrag einmal neu anstoßen: Fall Offen → Wird wiederholt */
  async #retryJob(actor: RequestActor, tripId: string, caseId: string, key: string): Promise<void> {
    const supportCase = await this.#db.supportCase.findFirst({
      where: { id: caseId, tripId },
      include: { outboxMessage: true },
    });
    const job = supportCase?.outboxMessage;
    if (!supportCase || !job) throw new HttpError(404, 'Fall oder Auftrag nicht gefunden');
    assertAllowed(
      decideAgentRequest(actor, {
        action: 'case.retryJob',
        caseStatus: supportCase.status,
        caseSource: supportCase.source,
        jobFailed: job.status === 'FAILED',
      }),
    );
    await this.#db.$transaction(async (tx) => {
      const changedCase = await tx.supportCase.updateMany({
        where: { id: caseId, status: 'OPEN' },
        data: { status: caseStatusMachine.transition('OPEN', 'RETRYING') },
      });
      const changedJob = await tx.outboxMessage.updateMany({
        where: { id: job.id, status: 'FAILED' },
        data: { status: 'WAITING', attempts: 0, nextAttemptAt: this.#clock() },
      });
      if (changedCase.count === 0 || changedJob.count === 0) {
        throw new HttpError(409, 'Fall oder Auftrag wurde gleichzeitig geändert', 'conflict');
      }
      await appendAudit(tx, audit(actor, tripId, 'case.retried', 'SupportCase', caseId, key));
    });
  }

  async #facts(trip: AgentTrip): Promise<AgentTripFacts> {
    const instance = await this.#db.processInstance.findUnique({
      where: { businessKey: trip.id },
      select: { activeSteps: true },
    });
    const ends = trip.bookings.flatMap((b) => (b.reservedUntil ? [b.reservedUntil.getTime()] : []));
    return {
      tripId: trip.id,
      tripStatus: trip.status,
      inPaymentPhase: instance?.activeSteps.includes(PAYMENT_SUBPROCESS) ?? false,
      payments: trip.payments.map((p) => ({
        id: p.id,
        status: p.status,
        linkId: p.providerLinkId,
        linkSentAt: p.linkSentAt,
      })),
      reservedUntil: ends.length > 0 ? new Date(Math.min(...ends)) : null,
      cases: trip.cases.map((c) => ({
        id: c.id,
        status: c.status,
        source: c.source,
        createdAt: c.createdAt,
        job: c.outboxMessage && { id: c.outboxMessage.id, done: c.outboxMessage.status === 'SENT' },
      })),
    };
  }

  async #alreadyDone(commands: AgentCommand[]): Promise<Set<string | null>> {
    if (commands.length === 0) return new Set();
    const entries = await this.#db.auditLogEntry.findMany({
      where: { idempotencyKey: { in: commands.map((c) => c.key) } },
      select: { idempotencyKey: true },
    });
    return new Set(entries.map((e) => e.idempotencyKey));
  }
}

function audit(
  actor: RequestActor,
  tripId: string,
  action: string,
  entityType: string,
  entityId: string,
  idempotencyKey: string,
): AuditEntry {
  return {
    tripId,
    actor: actorRef(actor),
    actorRole: 'PLATFORM_AGENT',
    action,
    entityType,
    entityId,
    idempotencyKey,
  };
}

/** Jemand war schneller oder der Stand passt nicht mehr – der nächste Lauf plant neu. */
function isExpected(error: unknown): boolean {
  return (
    isUniqueViolation(error) ||
    error instanceof HttpError ||
    error instanceof ProcessConflictError ||
    error instanceof ProcessStepNotActiveError
  );
}

/** Lässt den Agenten regelmäßig laufen; liefert eine Stopp-Funktion für das Herunterfahren. */
export function startBookingAgent(
  agent: BookingAgent,
  log: FastifyBaseLogger,
  intervalMs = 5_000,
): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const executed = await agent.run({ log });
      if (executed.length > 0) log.info({ count: executed.length }, 'Buchungs-Agent: Aktionen ausgeführt');
    } catch (error) {
      log.error({ err: error }, 'Buchungs-Agent fehlgeschlagen');
    } finally {
      running = false;
    }
  };
  void tick();
  const handle = setInterval(() => void tick(), intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}
