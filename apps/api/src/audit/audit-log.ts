import type { Prisma } from '../generated/prisma/client.ts';
import { announceTripChange, isInternalAction } from '../realtime/trip-changes.ts';

export interface AuditEntry {
  tripId: string | null;
  actor: { accountId: string | null; displayName: string };
  /** Rolle in dieser Situation: ORGANIZER, TRAVELER, BOOKING_STAFF … oder PLATFORM */
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  /** Keine E-Mails, keine Zahlungsdetails, keine internen Notizen */
  details?: Prisma.InputJsonValue;
  /** Gesetzt bei Aktionen, die wiederholt werden können: derselbe Schlüssel wird nur einmal protokolliert */
  idempotencyKey?: string;
  /** Echtzeit: Personen, deren Teilnahme mit dieser Aktion endet; ihre Ansicht soll sich trotzdem aktualisieren */
  formerTravelerIds?: string[];
}

/**
 * Nur anhängen: Es gibt bewusst keine Funktion zum Ändern oder Löschen von Einträgen. Weil jede schreibende Aktion
 * hier vorbeikommt, meldet dieselbe Stelle die Änderung auch an die offenen Ansichten (Echtzeit).
 */
export async function appendAudit(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
  await tx.auditLogEntry.create({
    data: {
      tripId: entry.tripId,
      actorAccountId: entry.actor.accountId,
      actorName: entry.actor.displayName,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...(entry.details !== undefined && { details: entry.details }),
      ...(entry.idempotencyKey !== undefined && { idempotencyKey: entry.idempotencyKey }),
    },
  });
  const tripId = entry.tripId ?? (entry.entityType === 'Trip' ? entry.entityId : null);
  if (!tripId) return;
  await announceTripChange(tx, {
    tripId,
    internal: isInternalAction(entry.action),
    ...(entry.formerTravelerIds && { formerTravelerIds: entry.formerTravelerIds }),
  });
}
