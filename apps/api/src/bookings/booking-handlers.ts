import { bookingStatusMachine, type ServiceKind } from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import { openCase } from '../cases/case-records.ts';
import type { Db } from '../db.ts';
import type { OutboxHandler, OutboxJob } from '../outbox/outbox.ts';
import type { PartnerGateway } from '../partners/partner-gateway.ts';

const toIso = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Service-Aufgaben 6 „Unterkunft buchen“ und 7 „Zugticket für alle buchen“: reservieren beim Partner und legen die
 * Buchung an (Reserviert bzw. Fehlgeschlagen). Idempotent – eine vorhandene Buchung wird nicht erneut angefragt,
 * und der Partner bekommt bei Wiederholung denselben Schlüssel.
 */
export function createBookingHandlers(options: {
  db: Db;
  partners: PartnerGateway;
}): Record<string, OutboxHandler> {
  const { db, partners } = options;

  const reserve =
    (kind: ServiceKind): OutboxHandler =>
    async (job: OutboxJob) => {
      if (!job.tripId) throw new Error('Auftrag ohne Reise');
      const offer = await db.offer.findFirst({
        where: { tripId: job.tripId, chosenAt: { not: null } },
        include: {
          trip: true,
          accommodationPartner: true,
          trainPartner: true,
          bookings: { where: { kind } },
        },
      });
      if (!offer) throw new Error('Kein gewähltes Angebot');
      if (offer.bookings.length > 0) return;
      const { trip } = offer;
      if (!trip.departureDate || !trip.returnDate) throw new Error('Reise ohne Termin');

      const partner = kind === 'RAIL' ? offer.trainPartner : offer.accommodationPartner;
      const amountCents =
        kind === 'RAIL'
          ? offer.trainPricePerPersonCents * offer.participantCount
          : offer.accommodationPriceCents;
      const result = await partners.reserve({
        idempotencyKey: job.idempotencyKey,
        partnerName: partner.name,
        kind,
        tripNumber: trip.number,
        participantCount: offer.participantCount,
        startDate: toIso(trip.departureDate),
        endDate: toIso(trip.returnDate),
        amountCents,
        ...(kind === 'RAIL' && { train: offer.train }),
      });

      await db.$transaction(async (tx) => {
        const booking = await tx.booking.create({
          data: {
            tripId: trip.id,
            offerId: offer.id,
            partnerId: partner.id,
            kind,
            amountCents,
            ...(result.outcome === 'reserved'
              ? {
                  status: 'RESERVED',
                  reservedUntil: result.reservedUntil,
                  partnerReference: result.reference,
                  ticket: result.ticket,
                }
              : { status: 'FAILED', failureReason: result.reason }),
          },
        });
        await appendAudit(tx, {
          tripId: trip.id,
          actor: { accountId: null, displayName: 'Plattform' },
          actorRole: 'PLATFORM',
          action: result.outcome === 'reserved' ? 'booking.reserved' : 'booking.failed',
          entityType: 'Booking',
          entityId: booking.id,
          // Keine Beträge: Den Verlauf sehen auch Mitreisende (Fußnote ¹⁰).
          details: { kind, partner: partner.name },
          idempotencyKey: job.idempotencyKey,
        });
        // Partner lehnt ab: Das Buchungsmanagement muss klären (A12) – ohne die Zahlung anzuhalten.
        if (result.outcome === 'rejected') {
          await openCase(tx, {
            tripId: trip.id,
            source: 'BOOKING_FAILED',
            problem: `${partner.name} hat die Reservierung abgelehnt: ${result.reason}`,
          });
        }
      });
    };

  /** Service-Aufgabe „Buchungen bestätigen“ nach vollständiger Zahlung: Reserviert → Bestätigt (A6) */
  const confirmBookings: OutboxHandler = async (job: OutboxJob) => {
    if (!job.tripId) throw new Error('Auftrag ohne Reise');
    const reserved = await db.booking.findMany({
      where: { tripId: job.tripId, status: 'RESERVED' },
      include: { partner: true },
    });
    for (const booking of reserved) {
      if (!booking.partnerReference) throw new Error('Reservierung ohne Referenz');
      await partners.confirm({
        partnerName: booking.partner.name,
        kind: booking.kind,
        reference: booking.partnerReference,
      });
      await db.$transaction(async (tx) => {
        const { count } = await tx.booking.updateMany({
          where: { id: booking.id, status: 'RESERVED' },
          data: { status: bookingStatusMachine.transition('RESERVED', 'CONFIRMED') },
        });
        if (count === 0) return;
        await appendAudit(tx, {
          tripId: booking.tripId,
          actor: { accountId: null, displayName: 'Plattform' },
          actorRole: 'PLATFORM',
          action: 'booking.confirmed',
          entityType: 'Booking',
          entityId: booking.id,
          details: { kind: booking.kind, partner: booking.partner.name },
          idempotencyKey: `${job.idempotencyKey}:${booking.id}`,
        });
      });
    }
  };

  return {
    reserveAccommodation: reserve('ACCOMMODATION'),
    reserveTrainTickets: reserve('RAIL'),
    confirmBookings,
  };
}
