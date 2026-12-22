import type { Prisma } from '../generated/prisma/client.ts';

export const TRIP_CHANGED_CHANNEL = 'trip_changed';

/** „An dieser Reise hat sich etwas geändert“ – bewusst ohne Inhalt; den holt die Oberfläche über die geprüfte API. */
export interface TripChange {
  tripId: string;
  /** Nur intern relevant (Notiz, Vorschlag …): Kund:innen erfahren nicht einmal, dass etwas passiert ist */
  internal: boolean;
  /** Personen, die gerade ihre Teilnahme verloren haben und deshalb nicht mehr in der Datenbank stehen */
  formerTravelerIds?: string[];
}

/** Einträge, von denen Kund:innen nichts erfahren dürfen */
const INTERNAL_ACTIONS: ReadonlySet<string> = new Set([
  'case.noteAdded',
  'case.retried',
  'case.handedOver',
  'agent.suggested',
  'approval.requested',
  'approval.rejected',
  'payment.reminded',
  'outbox.failed',
]);

export const isInternalAction = (action: string) => INTERNAL_ACTIONS.has(action);

/**
 * Meldet die Änderung über Postgres NOTIFY. Postgres stellt sie erst beim Commit zu (bei Rollback gar nicht) und
 * fasst gleiche Meldungen einer Transaktion zusammen.
 */
export async function announceTripChange(tx: Prisma.TransactionClient, change: TripChange): Promise<void> {
  await tx.$executeRaw`SELECT pg_notify(${TRIP_CHANGED_CHANNEL}, ${JSON.stringify(change)})`;
}
