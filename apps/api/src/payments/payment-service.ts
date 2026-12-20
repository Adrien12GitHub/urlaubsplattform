import { allSharesPaid, paymentStatusMachine, type TripStatus } from '@urlaub/domain';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import { Prisma } from '../generated/prisma/client.ts';
import {
  ProcessConflictError,
  ProcessStepNotActiveError,
  type ProcessRunner,
} from '../process/process-runner.ts';
import { applyMilestones } from '../trips/milestones.ts';
import type { PaymentWebhook } from './payment-provider.ts';

/** Nachricht im Teilprozess „Zahlung abwickeln“ (03-prozessmodell.bpmn) */
export const ALL_PAID_MESSAGE = 'Message_AlleAnteileBezahlt';

const PAYMENT_PROVIDER = { accountId: null, displayName: 'Zahlungsdienst' };
const PLATFORM = { accountId: null, displayName: 'Plattform' };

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

  /**
   * Läuft nach jedem bezahlten Anteil (nach dem Commit). Gleichzeitige Webhooks können beide hier ankommen – die
   * Engine nimmt die Nachricht nur einmal an, der zweite Versuch endet ohne Wirkung.
   */
  async completeIfAllPaid(tripId: string, log?: FastifyBaseLogger): Promise<boolean> {
    const payments = await this.#db.payment.findMany({ where: { tripId }, select: { status: true } });
    if (!allSharesPaid(payments.map((p) => p.status))) return false;
    try {
      await this.#runner.trigger(
        tripId,
        { kind: 'message', messageId: ALL_PAID_MESSAGE },
        {
          inTransaction: async (tx, snapshot) => {
            const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId }, select: { status: true } });
            await appendAudit(tx, {
              tripId,
              actor: PLATFORM,
              actorRole: 'PLATFORM',
              action: 'payments.allPaid',
              entityType: 'Trip',
              entityId: tripId,
            });
            await applyMilestones(tx, tripId, trip.status as TripStatus, snapshot.passed);
          },
        },
      );
      return true;
    } catch (error) {
      if (error instanceof ProcessStepNotActiveError || error instanceof ProcessConflictError) {
        log?.info({ tripId }, 'Nachricht „Alle Anteile bezahlt“ bereits zugestellt');
        return false;
      }
      throw error;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
