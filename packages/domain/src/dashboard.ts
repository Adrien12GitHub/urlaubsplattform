import type { PaymentMethod } from './payments.ts';
import type { ProcessStepKey } from './process-steps.ts';

/**
 * Kennzahlen für die Prozessverantwortung (docs/06-dashboard.md). Reine Funktionen: Die API liefert die Rohdaten,
 * hier wird gerechnet.
 */
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const DASHBOARD_RANGES = [7, 30, 90] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];
export const DEFAULT_DASHBOARD_RANGE: DashboardRange = 30;

/** Ziele aus dem Prototyp */
export const PAYMENT_SUCCESS_TARGET = 0.97;
export const CONFIRMATION_TARGET_MS = 2 * DAY_MS;

/** Prozessreihenfolge der Schritte im Diagramm */
export const DASHBOARD_STEPS: readonly ProcessStepKey[] = [
  'vote',
  'compareOffers',
  'booking',
  'payment',
  'resolveCase',
  'meetingPoint',
  'meet',
];

export function rangeStart(now: Date, days: DashboardRange): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** Aufenthalt einer Reise in einem Schritt; `leftAt` = null: steht noch dort */
export interface StepStay {
  tripId: string;
  step: ProcessStepKey;
  enteredAt: Date;
  leftAt: Date | null;
}

export interface StepStatistic {
  step: ProcessStepKey;
  /** Reisen, die jetzt in diesem Schritt stehen */
  trips: number;
  /** Ø Verweildauer der im Zeitraum abgeschlossenen Aufenthalte; null = keine */
  averageMs: number | null;
  bottleneck: boolean;
}

/** KPI 1: Reisen je Schritt und Ø Verweildauer. Engpass = längste Verweildauer unter Schritten mit Reisen. */
export function stepStatistics(stays: readonly StepStay[], from: Date, to: Date): StepStatistic[] {
  const rows = DASHBOARD_STEPS.map((step) => {
    const mine = stays.filter((s) => s.step === step);
    const durations = mine.flatMap((s) =>
      s.leftAt && inRange(s.leftAt, from, to) ? [s.leftAt.getTime() - s.enteredAt.getTime()] : [],
    );
    return {
      step,
      trips: new Set(mine.filter((s) => s.leftAt === null).map((s) => s.tripId)).size,
      averageMs: mean(durations),
      bottleneck: false,
    };
  });
  let slowest: (typeof rows)[number] | undefined;
  for (const row of rows) {
    if (row.trips === 0 || row.averageMs === null) continue;
    if (!slowest || row.averageMs > slowest.averageMs!) slowest = row;
  }
  if (slowest) slowest.bottleneck = true;
  return rows;
}

export interface PaymentAttemptFacts {
  method: PaymentMethod;
  succeeded: boolean;
  at: Date;
}

export interface SuccessRate {
  succeeded: number;
  total: number;
  /** null = keine Versuche im Zeitraum */
  rate: number | null;
}

export interface PaymentSuccess extends SuccessRate {
  /** null, solange es keine Versuche gibt */
  belowTarget: boolean | null;
  byMethod: ({ method: PaymentMethod } & SuccessRate)[];
}

/** KPI 2: Anteil erfolgreicher Zahlungsversuche – eine Zahlung kann mehrere Versuche haben (A4). */
export function paymentSuccess(
  attempts: readonly PaymentAttemptFacts[],
  from: Date,
  to: Date,
): PaymentSuccess {
  const current = attempts.filter((a) => inRange(a.at, from, to));
  const all = successRate(current);
  const methods = [...new Set(current.map((a) => a.method))].sort();
  return {
    ...all,
    belowTarget: all.rate === null ? null : all.rate < PAYMENT_SUCCESS_TARGET,
    byMethod: methods.map((method) => ({
      method,
      ...successRate(current.filter((a) => a.method === method)),
    })),
  };
}

function successRate(attempts: readonly PaymentAttemptFacts[]): SuccessRate {
  const succeeded = attempts.filter((a) => a.succeeded).length;
  return { succeeded, total: attempts.length, rate: attempts.length ? succeeded / attempts.length : null };
}

export interface ConfirmationFacts {
  /** „Angebot wählen & buchen“ */
  chosenAt: Date;
  /** Meilenstein „Reise gebucht“; null = noch unterwegs */
  bookedAt: Date | null;
}

export interface ConfirmationTime {
  medianMs: number | null;
  averageMs: number | null;
  /** im Zeitraum gebuchte Reisen */
  booked: number;
  /** Angebot gewählt, aber noch nicht gebucht */
  inProgress: number;
  overTarget: boolean | null;
}

/** KPI 3: Dauer von der Angebotswahl bis „Reise gebucht“ */
export function confirmationTime(
  trips: readonly ConfirmationFacts[],
  from: Date,
  to: Date,
): ConfirmationTime {
  const durations = trips.flatMap((t) =>
    t.bookedAt && inRange(t.bookedAt, from, to) ? [t.bookedAt.getTime() - t.chosenAt.getTime()] : [],
  );
  const medianMs = median(durations);
  return {
    medianMs,
    averageMs: mean(durations),
    booked: durations.length,
    inProgress: trips.filter((t) => t.bookedAt === null).length,
    overTarget: medianMs === null ? null : medianMs > CONFIRMATION_TARGET_MS,
  };
}

const inRange = (date: Date, from: Date, to: Date) => date >= from && date <= to;

function mean(values: readonly number[]): number | null {
  return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
