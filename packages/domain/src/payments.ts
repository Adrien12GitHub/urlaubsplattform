import { defineStateMachine } from './state-machine.ts';

/** Zahlungsstatus laut docs/02-domaenenmodell.md: Offen → Bezahlt | Abgelehnt, Abgelehnt → Offen bei neuem Link (A4). */
export const PAYMENT_STATUSES = ['OPEN', 'PAID', 'DECLINED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Zahlart (A1) */
export const PAYMENT_METHODS = ['CARD', 'PAYPAL', 'TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const paymentStatusMachine = defineStateMachine<PaymentStatus>('Zahlung', {
  OPEN: ['PAID', 'DECLINED'],
  PAID: [],
  DECLINED: ['OPEN'],
});

/**
 * Teilt den Gesamtpreis in Anteile, deren Summe genau dem Gesamtpreis entspricht (Invariante im Domänenmodell).
 * Rest-Cents gehen der Reihe nach an die ersten Anteile – die Organisatorin steht vorn (A25).
 */
export function splitShares(totalCents: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('Mindestens ein Anteil');
  if (!Number.isInteger(totalCents) || totalCents < 0) throw new RangeError('Gesamtpreis in ganzen Cent');
  const base = Math.floor(totalCents / count);
  const remainder = totalCents - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

/** Alle Anteile bezahlt → Nachricht „Alle Anteile bezahlt“ an den Prozess */
export function allSharesPaid(statuses: readonly PaymentStatus[]): boolean {
  return statuses.length > 0 && statuses.every((status) => status === 'PAID');
}
