import { caseStatusMachine, type CaseSource } from '@urlaub/domain';
import { appendAudit, type AuditEntry } from '../audit/audit-log.ts';
import type { Prisma } from '../generated/prisma/client.ts';

export const PLATFORM_ACTOR = { accountId: null, displayName: 'Plattform' };

/** Element-IDs aus 03-prozessmodell.bpmn rund um Aufgabe 10 */
export const TASK_RESOLVE_CASE = 'Task_10_FehlgeschlageneBuchungKlaeren';
export const PAYMENT_SUBPROCESS = 'Sub_ZahlungAbwickeln';
export const CASE_OPENED_MESSAGE = 'Message_FallEroeffnet';
export const DEADLINE_BOUNDARY = 'Boundary_Frist';

/** Legt einen Fall an (Status Offen) und protokolliert das – ohne den Freitext, der ist personenbezogen. */
export async function openCase(
  tx: Prisma.TransactionClient,
  input: {
    tripId: string;
    source: CaseSource;
    problem: string;
    reportedByTravelerId?: string | null;
    actor?: AuditEntry['actor'];
    actorRole?: string;
    idempotencyKey?: string;
  },
) {
  const created = await tx.supportCase.create({
    data: {
      tripId: input.tripId,
      source: input.source,
      problem: input.problem,
      reportedByTravelerId: input.reportedByTravelerId ?? null,
    },
  });
  await appendAudit(tx, {
    tripId: input.tripId,
    actor: input.actor ?? PLATFORM_ACTOR,
    actorRole: input.actorRole ?? 'PLATFORM',
    action: 'case.opened',
    entityType: 'SupportCase',
    entityId: created.id,
    details: { number: created.number, source: input.source },
    ...(input.idempotencyKey && { idempotencyKey: input.idempotencyKey }),
  });
  return created;
}

/** Schließt alle offenen Fälle einer Reise – wenn Aufgabe 10 erledigt ist (alle bezahlt oder Freigabe erteilt). */
export async function resolveOpenCases(
  tx: Prisma.TransactionClient,
  tripId: string,
  now: Date,
  actor: AuditEntry['actor'] = PLATFORM_ACTOR,
  actorRole = 'PLATFORM',
): Promise<void> {
  const open = await tx.supportCase.findMany({ where: { tripId, status: { not: 'RESOLVED' } } });
  for (const supportCase of open) {
    const { count } = await tx.supportCase.updateMany({
      where: { id: supportCase.id, status: supportCase.status },
      data: { status: caseStatusMachine.transition(supportCase.status, 'RESOLVED'), resolvedAt: now },
    });
    if (count === 0) continue;
    await appendAudit(tx, {
      tripId,
      actor,
      actorRole,
      action: 'case.resolved',
      entityType: 'SupportCase',
      entityId: supportCase.id,
      details: { number: supportCase.number },
    });
  }
}

/** Partner-Aufträge, deren endgültiges Scheitern einen Fall braucht (A12) – Benachrichtigungen nicht */
const PARTNER_TASKS = new Set(['reserveAccommodation', 'reserveTrainTickets', 'confirmBookings']);

/** Outbox-Auftrag nach allen Wiederholungen gescheitert → Fall „Offen“ (A15: Wiederholung aufgegeben) */
export async function openCaseOnFinalFailure(
  tx: Prisma.TransactionClient,
  job: { id: string; tripId: string | null; type: string },
): Promise<void> {
  if (!job.tripId || !PARTNER_TASKS.has(job.type)) return;
  await openCase(tx, {
    tripId: job.tripId,
    source: 'PARTNER_UNREACHABLE',
    problem: `Partner nicht erreichbar, Auftrag „${job.type}“ nach allen Wiederholungen gescheitert`,
    idempotencyKey: `case:outbox:${job.id}`,
  });
}
