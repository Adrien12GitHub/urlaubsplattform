import { paymentStatusMachine, type PaymentMethod } from '@urlaub/domain';
import { appendAudit, type AuditEntry } from '../audit/audit-log.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { HttpError } from '../http-error.ts';
import type { PaymentProvider } from './payment-provider.ts';

export const PAYMENT_LINK_MAIL = 'email.paymentLink';
export const PAYMENT_REMINDER_MAIL = 'email.paymentReminder';

/** Zahlarten bei „Andere Zahlart“: alles außer Karte */
export const METHODS_WITHOUT_CARD: PaymentMethod[] = ['PAYPAL', 'TRANSFER'];

interface PaymentForLink {
  id: string;
  tripId: string;
  amountCents: number;
  traveler: { language: 'de' | 'en'; declinesCards: boolean };
  trip: { number: number; destination: string };
}

/** Holt einen Zahlungslink beim Zahlungsdienst – Verwendungszweck ohne personenbezogene Daten. */
export function requestLink(
  provider: PaymentProvider,
  publicUrl: string,
  payment: PaymentForLink,
  methods?: PaymentMethod[],
) {
  return provider.createLink({
    reference: payment.id,
    amountCents: payment.amountCents,
    description: `Reise ${payment.trip.number} · ${payment.trip.destination}`,
    language: payment.traveler.language,
    returnUrl: `${publicUrl.replace(/\/$/, '')}/trips/${payment.tripId}?payment=submitted`,
    declineCard: payment.traveler.declinesCards,
    ...(methods && { methods }),
  });
}

/** E-Mail mit dem aktuellen Link in den Postausgang – je Link genau einmal (Idempotenz-Schlüssel) */
export async function enqueueLinkMail(
  tx: Prisma.TransactionClient,
  tripId: string,
  paymentId: string,
  linkId: string,
) {
  await tx.outboxMessage.create({
    data: {
      tripId,
      type: PAYMENT_LINK_MAIL,
      payload: { paymentId },
      idempotencyKey: `${PAYMENT_LINK_MAIL}:${paymentId}:${linkId}`,
    },
  });
}

/**
 * „Zahlungslink neu senden“ bzw. „Andere Zahlart“ (Maske 4): neuer Link ersetzt den alten, eine abgelehnte Zahlung
 * wird wieder Offen (A4), die E-Mail geht in der Sprache der Reisenden raus.
 */
export async function renewPaymentLink(options: {
  db: Db;
  provider: PaymentProvider;
  publicUrl: string;
  paymentId: string;
  withoutCard: boolean;
  actor: AuditEntry['actor'];
  actorRole: string;
  idempotencyKey?: string;
  /** Nur ersetzen, wenn dieser Link noch der aktuelle ist (Vorschlag des Agenten) */
  expectedLinkId?: string;
  /** Weitere Änderungen, die nur zusammen mit dem neuen Link gelten */
  alsoInTransaction?: (tx: Prisma.TransactionClient) => Promise<void>;
}): Promise<void> {
  const { db, provider } = options;
  const payment = await db.payment.findUniqueOrThrow({
    where: { id: options.paymentId },
    include: { traveler: true, trip: true },
  });
  if (payment.status === 'PAID')
    throw new HttpError(409, 'Dieser Anteil ist bereits bezahlt', 'paymentNotResendable');
  if (options.expectedLinkId !== undefined && options.expectedLinkId !== payment.providerLinkId) {
    throw new HttpError(409, 'Der Zahlungslink wurde schon ersetzt', 'suggestionOutdated');
  }
  const link = await requestLink(
    provider,
    options.publicUrl,
    payment,
    options.withoutCard ? METHODS_WITHOUT_CARD : undefined,
  );

  await db.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: payment.status, providerLinkId: payment.providerLinkId },
      data: {
        status:
          payment.status === 'DECLINED'
            ? paymentStatusMachine.transition('DECLINED', 'OPEN')
            : payment.status,
        providerLinkId: link.linkId,
        linkUrl: link.url,
        linkSentAt: null,
      },
    });
    if (count === 0) throw new HttpError(409, 'Die Zahlung wurde gleichzeitig geändert', 'conflict');
    await options.alsoInTransaction?.(tx);
    await enqueueLinkMail(tx, payment.tripId, payment.id, link.linkId);
    await appendAudit(tx, {
      tripId: payment.tripId,
      actor: options.actor,
      actorRole: options.actorRole,
      action: 'payment.linkRenewed',
      entityType: 'Payment',
      entityId: payment.id,
      details: { from: payment.status, to: 'OPEN', withoutCard: options.withoutCard },
      ...(options.idempotencyKey && { idempotencyKey: options.idempotencyKey }),
    });
  });
  if (payment.providerLinkId) await provider.cancelLink(payment.providerLinkId);
}
