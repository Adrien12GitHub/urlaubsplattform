import { createBookingHandlers } from '../bookings/booking-handlers.ts';
import type { Db } from '../db.ts';
import { createMeetingPointHandlers } from '../meeting-point/meeting-point-handlers.ts';
import type { Mailer } from '../notifications/mailer.ts';
import type { PartnerGateway } from '../partners/partner-gateway.ts';
import { createPaymentHandlers } from '../payments/payment-handlers.ts';
import type { PaymentProvider } from '../payments/payment-provider.ts';
import type { OutboxHandler } from './outbox.ts';

/** Alle Service- und Sendeaufgaben, die der Outbox-Worker ausführt – im Server wie in den Tests dieselben. */
export function createOutboxHandlers(options: {
  db: Db;
  partners: PartnerGateway;
  payments: PaymentProvider;
  mailer: Mailer;
  publicUrl: string;
}): Record<string, OutboxHandler> {
  return {
    ...createBookingHandlers({ db: options.db, partners: options.partners }),
    ...createPaymentHandlers({
      db: options.db,
      provider: options.payments,
      mailer: options.mailer,
      publicUrl: options.publicUrl,
    }),
    ...createMeetingPointHandlers({ db: options.db, mailer: options.mailer, publicUrl: options.publicUrl }),
  };
}
