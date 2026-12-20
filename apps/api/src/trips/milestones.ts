import { TRIP_STATUS_MILESTONE, tripStatusMachine, type TripStatus } from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { ProcessConflictError } from '../process/process-runner.ts';

/**
 * Meilensteine aus der Engine setzen den Reisestatus – ausschließlich über den Statusautomaten der Domäne.
 * Die Bedingung auf den alten Status schützt vor gleichzeitigen Änderungen.
 */
export async function applyMilestones(
  tx: Prisma.TransactionClient,
  tripId: string,
  from: TripStatus,
  passed: readonly string[],
) {
  let status = from;
  for (const elementId of passed) {
    const target = TRIP_STATUS_MILESTONE[elementId];
    if (!target) continue;
    const next = tripStatusMachine.transition(status, target);
    const { count } = await tx.trip.updateMany({ where: { id: tripId, status }, data: { status: next } });
    if (count === 0) throw new ProcessConflictError();
    await appendAudit(tx, {
      tripId,
      actor: { accountId: null, displayName: 'Plattform' },
      actorRole: 'PLATFORM',
      action: 'trip.statusChanged',
      entityType: 'Trip',
      entityId: tripId,
      details: { from: status, to: next, milestone: elementId },
    });
    status = next;
  }
}
