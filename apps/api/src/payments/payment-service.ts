import { allSharesPaid, paymentStatusMachine } from '@urlaub/domain';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import { isUniqueViolation } from '../prisma-errors.ts';
import { endPaymentPhase } from '../cases/resolution.ts';
import { ProcessConflictError, type ProcessRunner } from '../process/process-runner.ts';
import type { PaymentWebhook } from './payment-provider.ts';

const PAYMENT_PROVIDER = { accountId: null, displayName: 'Zahlungsdienst' };

export type WebhookOutcome = 'applied' | 'duplicate' | 'ignored';

/**
 * Verarbeitet Ergebnisse des Zahlungsdienstes: Offen → Bezahlt | Abgelehnt. Idempotent über die Event-ID (Unique-
 * Schlüssel im AuditLog). Sind danach alle Anteile bezahlt, geht die Nachricht „Alle Anteile bezahlt“ an den Prozess.
 */
export class PaymentService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #clock: () => Date;

  constructor(options: { db: Db; runner: ProcessRunner; clock?: () => Date }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#clock = options.clock ?? (() => new Date());
  }

  async handleWebhook(event: PaymentWebhook, log?: FastifyBaseLogger): Promise<WebhookOutcome> {
    const target = event.type === 'payment.succeeded' ? 'PAID' : 'DECLINED';
    let tripId: string | null = null;
    let outcome: WebhookOutcome;
    try {
      outcome = await this.#db.$transaction(async (tx) => {
        const payment = await tx.payment.findUnique({ where: { id: event.reference } });
        // Nur der aktuelle Link einer offenen Zahlung zählt; alte Links und Wiederholungen ändern nichts.
        const applicable =
          payment !== null &&
          payment.providerLinkId === event.linkId &&
          paymentStatusMachine.canTransition(payment.status, target);
        if (applicable) {
          const { count } = await tx.payment.updateMany({
            where: { id: payment.id, status: payment.status, providerLinkId: event.linkId },
            data: {
              status: paymentStatusMachine.transition(payment.status, target),
              method: event.method,
              ...(target === 'PAID' && { paidAt: this.#clock() }),
            },
          });
          if (count === 0) throw new ProcessConflictError();
          await tx.paymentAttempt.create({
            data: {
              paymentId: payment.id,
              method: event.method,
              succeeded: target === 'PAID',
              createdAt: this.#clock(),
            },
          });
          tripId = payment.tripId;
        }
        await appendAudit(tx, {
          tripId: applicable ? payment.tripId : null,
          actor: PAYMENT_PROVIDER,
          actorRole: 'PAYMENT_PROVIDER',
          action: !applicable
            ? 'payment.webhookIgnored'
            : target === 'PAID'
              ? 'payment.paid'
              : 'payment.declined',
          entityType: 'Payment',
          entityId: event.reference,
          // Keine Zahlungsdetails im Verlauf – Zahlart steht nur an der Zahlung selbst.
          details: { event: event.id },
          idempotencyKey: `payment-webhook:${event.id}`,
        });
        return applicable ? 'applied' : 'ignored';
      });
    } catch (error) {
      if (isUniqueViolation(error)) return 'duplicate';
      throw error;
    }

    if (outcome === 'applied' && target === 'PAID' && tripId) await this.completeIfAllPaid(tripId, log);
    return outcome;
  }

  /** Läuft nach jedem bezahlten Anteil (nach dem Commit): Sind alle bezahlt, endet die Zahlungsphase. */
  async completeIfAllPaid(tripId: string, log?: FastifyBaseLogger): Promise<boolean> {
    const payments = await this.#db.payment.findMany({ where: { tripId }, select: { status: true } });
    if (!allSharesPaid(payments.map((p) => p.status))) return false;
    return endPaymentPhase({
      db: this.#db,
      runner: this.#runner,
      tripId,
      reason: 'allPaid',
      clock: this.#clock,
      log,
    });
  }
}
