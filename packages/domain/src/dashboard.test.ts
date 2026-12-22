import { describe, expect, it } from 'vitest';
import { confirmationTime, paymentSuccess, rangeStart, stepStatistics, type StepStay } from './dashboard.ts';
import { stepKeyOf, type ProcessStepKey } from './process-steps.ts';

const NOW = new Date('2026-12-20T12:00:00Z');
const FROM = rangeStart(NOW, 30);
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const stay = (tripId: string, step: ProcessStepKey, entered: number, left: number | null): StepStay => ({
  tripId,
  step,
  enteredAt: ago(entered),
  leftAt: left === null ? null : ago(left),
});
const row = (stays: StepStay[], step: ProcessStepKey) =>
  stepStatistics(stays, FROM, NOW).find((r) => r.step === step)!;

describe('KPI 1 · Reisen je Schritt und Verweildauer', () => {
  it('zählt aktuelle Reisen und mittelt nur abgeschlossene Aufenthalte im Zeitraum', () => {
    const stays = [
      stay('a', 'payment', 50, 40), // 10 Std.
      stay('b', 'payment', 60, 40), // 20 Std.
      stay('c', 'payment', 500, null),
      stay('d', 'payment', 2000, 1000), // vor dem Zeitraum beendet
    ];
    expect(row(stays, 'payment')).toMatchObject({ trips: 1, averageMs: 15 * HOUR });
  });

  it('zählt eine Reise je Schritt nur einmal (Unterkunft und Bahn laufen parallel)', () => {
    expect(row([stay('a', 'booking', 1, null), stay('a', 'booking', 1, null)], 'booking').trips).toBe(1);
  });

  it('Engpass: längste Verweildauer unter Schritten, in denen gerade Reisen stehen', () => {
    const stays = [
      stay('a', 'vote', 100, 10), // länger, aber niemand steht dort
      stay('a', 'payment', 30, 10),
      stay('b', 'payment', 5, null),
      stay('c', 'compareOffers', 12, 10),
      stay('d', 'compareOffers', 5, null),
    ];
    const marked = stepStatistics(stays, FROM, NOW).filter((r) => r.bottleneck);
    expect(marked.map((r) => r.step)).toEqual(['payment']);
  });

  it('ohne Daten: alle Schritte in Prozessreihenfolge, kein Engpass', () => {
    const rows = stepStatistics([], FROM, NOW);
    expect(rows.map((r) => r.step)).toEqual([
      'vote',
      'compareOffers',
      'booking',
      'payment',
      'resolveCase',
      'meetingPoint',
      'meet',
    ]);
    expect(rows.every((r) => r.trips === 0 && r.averageMs === null && !r.bottleneck)).toBe(true);
  });

  it('BPMN-Elemente ohne eigenen Schritt (Timer, Nachrichten) haben keinen Schlüssel', () => {
    expect(stepKeyOf('Sub_ZahlungAbwickeln')).toBe('payment');
    expect(stepKeyOf('Boundary_Irgendwas')).toBeNull();
  });
});

describe('KPI 2 · Anteil erfolgreicher Zahlungen', () => {
  it('rechnet je Versuch, mit Aufschlüsselung nach Zahlart', () => {
    const result = paymentSuccess(
      [
        { method: 'CARD', succeeded: true, at: ago(1) },
        { method: 'CARD', succeeded: false, at: ago(2) },
        { method: 'PAYPAL', succeeded: true, at: ago(3) },
        { method: 'PAYPAL', succeeded: true, at: ago(4) },
        { method: 'CARD', succeeded: false, at: ago(24 * 31) },
      ],
      FROM,
      NOW,
    );
    expect(result).toMatchObject({ succeeded: 3, total: 4, rate: 0.75, belowTarget: true });
    expect(result.byMethod).toEqual([
      { method: 'CARD', succeeded: 1, total: 2, rate: 0.5 },
      { method: 'PAYPAL', succeeded: 2, total: 2, rate: 1 },
    ]);
  });

  it('ohne Versuche: keine Quote statt 0 %; genau 97 % ist im Ziel', () => {
    expect(paymentSuccess([], FROM, NOW)).toMatchObject({ rate: null, belowTarget: null });
    const attempts = Array.from({ length: 100 }, (_, i) => ({
      method: 'CARD' as const,
      succeeded: i >= 3,
      at: ago(1),
    }));
    expect(paymentSuccess(attempts, FROM, NOW).belowTarget).toBe(false);
  });
});

describe('KPI 3 · Dauer bis Buchungsbestätigung', () => {
  it('Median und Mittelwert der im Zeitraum gebuchten Reisen, dazu die laufenden', () => {
    const result = confirmationTime(
      [
        { chosenAt: ago(20), bookedAt: ago(10) }, // 10
        { chosenAt: ago(30), bookedAt: ago(10) }, // 20
        { chosenAt: ago(110), bookedAt: ago(10) }, // 100
        { chosenAt: ago(1000), bookedAt: ago(900) }, // außerhalb
        { chosenAt: ago(5), bookedAt: null },
      ],
      FROM,
      NOW,
    );
    expect(result).toEqual({
      medianMs: 20 * HOUR,
      averageMs: (130 / 3) * HOUR,
      booked: 3,
      inProgress: 1,
      overTarget: false,
    });
  });

  it('gerade Anzahl: Mitte der beiden mittleren Werte; über 2 Tagen gilt als über Ziel', () => {
    const result = confirmationTime(
      [
        { chosenAt: ago(60), bookedAt: ago(10) },
        { chosenAt: ago(70), bookedAt: ago(10) },
      ],
      FROM,
      NOW,
    );
    expect(result).toMatchObject({ medianMs: 55 * HOUR, overTarget: true });
    expect(confirmationTime([], FROM, NOW)).toMatchObject({ medianMs: null, overTarget: null });
  });
});
