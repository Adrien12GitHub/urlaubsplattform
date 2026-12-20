import { defineStateMachine } from './state-machine.ts';

export const SERVICE_KINDS = ['ACCOMMODATION', 'RAIL'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

/** Buchungsstatus laut docs/02-domaenenmodell.md inkl. A14 (Fehlgeschlagen → Bestätigt nach Klärung). */
export const BOOKING_STATUSES = ['RESERVED', 'CONFIRMED', 'FAILED', 'CANCELLED'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const bookingStatusMachine = defineStateMachine<BookingStatus>('Buchung', {
  RESERVED: ['CONFIRMED', 'FAILED', 'CANCELLED'],
  CONFIRMED: ['CANCELLED'],
  FAILED: ['CONFIRMED'],
  CANCELLED: [],
});
