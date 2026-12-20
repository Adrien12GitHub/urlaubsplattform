import { describe, expect, it } from 'vitest';
import { allSharesPaid, paymentStatusMachine, splitShares } from './payments.ts';

describe('splitShares', () => {
  it('teilt 575 € auf fünf Personen in je 115 €', () => {
    expect(splitShares(57_500, 5)).toEqual([11_500, 11_500, 11_500, 11_500, 11_500]);
  });

  it('verteilt Rest-Cents auf die ersten Anteile, Summe bleibt der Gesamtpreis', () => {
    const shares = splitShares(10_000, 3);
    expect(shares).toEqual([3_334, 3_333, 3_333]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(10_000);
  });

  it('lehnt ungültige Eingaben ab', () => {
    expect(() => splitShares(10_000, 0)).toThrow(RangeError);
    expect(() => splitShares(10.5, 2)).toThrow(RangeError);
  });
});

describe('Zahlungsstatus', () => {
  it('erlaubt Offen → Bezahlt | Abgelehnt und Abgelehnt → Offen (A4)', () => {
    expect(paymentStatusMachine.transition('OPEN', 'PAID')).toBe('PAID');
    expect(paymentStatusMachine.transition('OPEN', 'DECLINED')).toBe('DECLINED');
    expect(paymentStatusMachine.transition('DECLINED', 'OPEN')).toBe('OPEN');
  });

  it('verbietet Änderungen an einer bezahlten Zahlung und Abgelehnt → Bezahlt', () => {
    expect(paymentStatusMachine.canTransition('PAID', 'OPEN')).toBe(false);
    expect(paymentStatusMachine.canTransition('PAID', 'DECLINED')).toBe(false);
    expect(paymentStatusMachine.canTransition('DECLINED', 'PAID')).toBe(false);
  });

  it('alle bezahlt nur, wenn es Anteile gibt und keiner offen oder abgelehnt ist', () => {
    expect(allSharesPaid(['PAID', 'PAID'])).toBe(true);
    expect(allSharesPaid(['PAID', 'DECLINED'])).toBe(false);
    expect(allSharesPaid([])).toBe(false);
  });
});
