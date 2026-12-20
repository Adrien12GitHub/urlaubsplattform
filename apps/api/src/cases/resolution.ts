import type { TripStatus } from '@urlaub/domain';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit, type AuditEntry } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import {
  ProcessConflictError,
  ProcessStepNotActiveError,
  type ProcessRunner,
  type ProcessTrigger,
} from '../process/process-runner.ts';
import { applyMilestones } from '../trips/milestones.ts';
import { PAYMENT_SUBPROCESS, PLATFORM_ACTOR, resolveOpenCases, TASK_RESOLVE_CASE } from './case-records.ts';

export const ALL_PAID_MESSAGE = 'Message_AlleAnteileBezahlt';

export type PaymentPhaseEnd = 'allPaid' | 'approvalGranted';

/**
 * Beendet die Zahlungsphase – entweder regulär im Teilprozess (Nachricht „Alle Anteile bezahlt“) oder, wenn ein Fall
 * die Zahlung unterbrochen hat, über Aufgabe 10 „Fehlgeschlagene Buchung klären“ (alle bezahlt oder Freigabe
 * erteilt). Danach bestätigt die Plattform die Buchungen, die Reise ist gebucht, offene Fälle sind erledigt.
 * Gleichzeitige Aufrufe sind harmlos: Die Engine nimmt den Schritt nur einmal an.
 */
export async function endPaymentPhase(options: {
  db: Db;
  runner: ProcessRunner;
  tripId: string;
  reason: PaymentPhaseEnd;
  clock: () => Date;
  actor?: AuditEntry['actor'];
  actorRole?: string;
  log?: FastifyBaseLogger | undefined;
  /** Weitere Änderungen, die nur zusammen mit dem Prozessschritt gelten (z. B. Freigabe erteilt) */
  alsoInTransaction?: (tx: Prisma.TransactionClient) => Promise<void>;
}): Promise<boolean> {
  const { db, runner, tripId, reason, clock, log } = options;
  const instance = await db.processInstance.findUnique({ where: { businessKey: tripId } });
  if (!instance) return false;

  let trigger: ProcessTrigger;
  if (instance.activeSteps.includes(TASK_RESOLVE_CASE)) {
    trigger = { kind: 'task', elementId: TASK_RESOLVE_CASE };
  } else if (reason === 'allPaid' && instance.activeSteps.includes(PAYMENT_SUBPROCESS)) {
    trigger = { kind: 'message', messageId: ALL_PAID_MESSAGE };
  } else {
    return false;
  }

  try {
    await runner.trigger(tripId, trigger, {
      expectedVersion: instance.version,
      inTransaction: async (tx, snapshot) => {
        await options.alsoInTransaction?.(tx);
        const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId }, select: { status: true } });
        if (reason === 'allPaid') {
          await appendAudit(tx, {
            tripId,
            actor: PLATFORM_ACTOR,
            actorRole: 'PLATFORM',
            action: 'payments.allPaid',
            entityType: 'Trip',
            entityId: tripId,
          });
        }
        if (trigger.kind === 'task') {
          await resolveOpenCases(tx, tripId, clock(), options.actor, options.actorRole);
        }
        await applyMilestones(tx, tripId, trip.status as TripStatus, snapshot.passed);
      },
    });
    return true;
  } catch (error) {
    if (error instanceof ProcessStepNotActiveError || error instanceof ProcessConflictError) {
      log?.info({ tripId }, 'Zahlungsphase bereits beendet');
      return false;
    }
    throw error;
  }
}
