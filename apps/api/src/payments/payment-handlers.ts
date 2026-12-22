import { offerPricing, splitShares } from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import type { Mailer } from '../notifications/mailer.ts';
import { paymentLinkMail, paymentReminderMail } from '../notifications/templates.ts';
import type { OutboxHandler, OutboxJob } from '../outbox/outbox.ts';
import { enqueueLinkMail, PAYMENT_LINK_MAIL, PAYMENT_REMINDER_MAIL, requestLink } from './payment-links.ts';
import type { PaymentProvider } from './payment-provider.ts';

const PLATFORM = { accountId: null, displayName: 'Plattform' };

/**
 * Sendeaufgabe „Zahlungslinks an alle senden (ein Anteil je Teilnahme)“: legt je Teilnahme eine Zahlung an (Offen),
 * holt beim Zahlungsdienst einen Link und stellt die E-Mail in den Postausgang. Wiederholbar: Vorhandene Zahlungen
 * und Links bleiben, es kommt nur hinzu, was fehlt.
 */
export function createPaymentHandlers(options: {
  db: Db;
  provider: PaymentProvider;
  mailer: Mailer;
  publicUrl: string;
}): Record<string, OutboxHandler> {
  const { db, provider, mailer } = options;
  const publicUrl = options.publicUrl.replace(/\/$/, '');

  const sendPaymentLinks: OutboxHandler = async (job: OutboxJob) => {
    if (!job.tripId) throw new Error('Auftrag ohne Reise');
    const trip = await db.trip.findUniqueOrThrow({
      where: { id: job.tripId },
      include: {
        offers: { where: { chosenAt: { not: null } } },
        participations: {
          include: { traveler: true },
          orderBy: [{ role: 'asc' }, { traveler: { name: 'asc' } }],
        },
      },
    });
    const offer = trip.offers[0];
    if (!offer) throw new Error('Kein gewähltes Angebot');
    // Die Gruppe ist seit der Angebotswahl fest (A22); weicht sie ab, stimmt etwas grundsätzlich nicht.
    if (trip.participations.length !== offer.participantCount)
      throw new Error('Gruppe passt nicht zum Angebot');

    const { totalCents } = offerPricing(offer);
    const shares = splitShares(totalCents, trip.participations.length);
    await db.payment.createMany({
      data: trip.participations.map((p, index) => ({
        tripId: trip.id,
        travelerId: p.travelerId,
        amountCents: shares[index]!,
      })),
      skipDuplicates: true,
    });

    const withoutLink = await db.payment.findMany({
      where: { tripId: trip.id, providerLinkId: null },
      include: { traveler: true, trip: true },
    });
    for (const payment of withoutLink) {
      const link = await requestLink(provider, publicUrl, payment);
      await db.$transaction(async (tx) => {
        const { count } = await tx.payment.updateMany({
          where: { id: payment.id, providerLinkId: null },
          data: { providerLinkId: link.linkId, linkUrl: link.url },
        });
        if (count === 0) return;
        await enqueueLinkMail(tx, trip.id, payment.id, link.linkId);
      });
    }

    if (withoutLink.length > 0) {
      await db.$transaction((tx) =>
        appendAudit(tx, {
          tripId: trip.id,
          actor: PLATFORM,
          actorRole: 'PLATFORM',
          action: 'payment.linksSent',
          entityType: 'Trip',
          entityId: trip.id,
          details: { count: withoutLink.length },
          idempotencyKey: `${job.idempotencyKey}:audit`,
        }),
      );
    }
  };

  /** Text in der Sprache der Reisenden; null, wenn nichts mehr zu bezahlen ist (z. B. inzwischen bezahlt) */
  const composeMail = async (job: OutboxJob, template: typeof paymentLinkMail) => {
    const { paymentId } = job.payload as { paymentId: string };
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { traveler: true, trip: true },
    });
    if (payment.status !== 'OPEN' || !payment.linkUrl) return null;
    const mail = template({
      language: payment.traveler.language,
      name: payment.traveler.name,
      tripTitle: payment.trip.title,
      destination: payment.trip.destination,
      amountCents: payment.amountCents,
      url: payment.linkUrl,
    });
    return { paymentId, message: { to: payment.traveler.email, ...mail } };
  };

  /** E-Mail mit dem aktuellen Zahlungslink */
  const sendPaymentLinkMail: OutboxHandler = async (job: OutboxJob) => {
    const mail = await composeMail(job, paymentLinkMail);
    if (!mail) return;
    await mailer.send(mail.message);
    await db.payment.update({ where: { id: mail.paymentId }, data: { linkSentAt: new Date() } });
  };

  /** Erinnerung des Agenten: derselbe Link, `linkSentAt` bleibt stehen */
  const sendReminderMail: OutboxHandler = async (job: OutboxJob) => {
    const mail = await composeMail(job, paymentReminderMail);
    if (mail) await mailer.send(mail.message);
  };

  return {
    sendPaymentLinks,
    [PAYMENT_LINK_MAIL]: sendPaymentLinkMail,
    [PAYMENT_REMINDER_MAIL]: sendReminderMail,
  };
}
