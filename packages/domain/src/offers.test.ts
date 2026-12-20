import { describe, expect, it } from 'vitest';
import { bookingStatusMachine } from './booking-status.ts';
import {
  commissionCents,
  isInBudget,
  isPriceGuaranteed,
  offerPricing,
  priceGuaranteedUntil,
  suggestedBudgetCents,
} from './offers.ts';

describe('Angebotspreise', () => {
  it('„Weekend Hamburg“: 575 € gesamt, 115 € p. P., im Budget von 120 € (A17)', () => {
    const pricing = offerPricing({
      accommodationPriceCents: 28_500,
      trainPricePerPersonCents: 5_800,
      participantCount: 5,
    });
    expect(pricing).toEqual({ totalCents: 57_500, perPersonCents: 11_500 });
    expect(isInBudget(pricing.perPersonCents, 12_000)).toBe(true);
    expect(isInBudget(pricing.perPersonCents, 11_499)).toBe(false);
  });

  it('rundet den Preis pro Person kaufmännisch', () => {
    expect(
      offerPricing({ accommodationPriceCents: 10_000, trainPricePerPersonCents: 0, participantCount: 3 }),
    ).toEqual({
      totalCents: 10_000,
      perPersonCents: 3_333,
    });
    expect(
      offerPricing({ accommodationPriceCents: 5, trainPricePerPersonCents: 0, participantCount: 2 })
        .perPersonCents,
    ).toBe(3);
  });

  it('lehnt eine Gruppe ohne Teilnehmende ab', () => {
    expect(() =>
      offerPricing({ accommodationPriceCents: 1, trainPricePerPersonCents: 1, participantCount: 0 }),
    ).toThrow(RangeError);
  });

  it('schlägt das Budget auf volle 10 € aufgerundet vor (Maske 2: „auf 140 € erhöhen“)', () => {
    expect(suggestedBudgetCents(13_100)).toBe(14_000);
    expect(suggestedBudgetCents(14_000)).toBe(14_000);
  });

  it('sichert den Preis 30 Minuten', () => {
    const created = new Date('2027-01-10T12:00:00Z');
    const until = priceGuaranteedUntil(created);
    expect(until.toISOString()).toBe('2027-01-10T12:30:00.000Z');
    expect(isPriceGuaranteed(until, new Date('2027-01-10T12:29:59Z'))).toBe(true);
    expect(isPriceGuaranteed(until, until)).toBe(false);
  });

  it('berechnet die Provision aus Basispunkten', () => {
    expect(commissionCents(28_500, 1_000)).toBe(2_850);
  });
});

describe('Buchungsstatus', () => {
  it('erlaubt die Übergänge aus dem Domänenmodell', () => {
    expect(bookingStatusMachine.canTransition('RESERVED', 'CONFIRMED')).toBe(true);
    expect(bookingStatusMachine.canTransition('FAILED', 'CONFIRMED')).toBe(true); // A14
    expect(bookingStatusMachine.canTransition('CONFIRMED', 'CANCELLED')).toBe(true);
  });

  it('verbietet Rückschritte und Änderungen nach Storno', () => {
    expect(() => bookingStatusMachine.transition('CONFIRMED', 'RESERVED')).toThrow();
    expect(bookingStatusMachine.allowedTargets('CANCELLED')).toEqual([]);
    expect(bookingStatusMachine.canTransition('FAILED', 'CANCELLED')).toBe(false);
  });
});
