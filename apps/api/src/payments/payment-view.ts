import type { PaymentMethod, PaymentStatus } from '@urlaub/domain';

/** DTO `PaymentOwn` (Fußnote ¹¹): eigener Anteil mit Zahlart und Status; den Link nur, solange bezahlt werden darf */
export interface OwnPaymentView {
  amountCents: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
  payUrl: string | null;
}

/**
 * DTO `PaymentOverview`: wer hat bezahlt. Organisator/in bekommt nur Name und Status; Zahlart und Betrag sieht nur
 * das Backoffice (R auf Zahlung), um Zahlungsprobleme zu klären.
 */
export interface PaymentOverviewEntry {
  name: string;
  isMe: boolean;
  status: PaymentStatus;
  method?: PaymentMethod | null;
  amountCents?: number;
}

interface PaymentRecord {
  travelerId: string;
  amountCents: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
  linkUrl: string | null;
  traveler: { name: string };
}

export function toOwnPayment(payment: PaymentRecord, canPay: boolean): OwnPaymentView {
  return {
    amountCents: payment.amountCents,
    status: payment.status,
    method: payment.method,
    payUrl: canPay ? payment.linkUrl : null,
  };
}

export function toOverview(
  payments: readonly PaymentRecord[],
  myTravelerId: string | null,
  withDetails: boolean,
): PaymentOverviewEntry[] {
  return payments
    .map((payment) => ({
      name: payment.traveler.name,
      isMe: payment.travelerId === myTravelerId,
      status: payment.status,
      ...(withDetails && { method: payment.method, amountCents: payment.amountCents }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
