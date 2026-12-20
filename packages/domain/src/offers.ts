/**
 * Preisregeln für Angebote (docs/02-domaenenmodell.md, „Abgeleitete Attribute“) – alle Beträge in Cent.
 */
export const PRICE_GUARANTEE_MINUTES = 30;
const BUDGET_STEP_CENTS = 1_000;

export interface OfferPriceInput {
  accommodationPriceCents: number;
  trainPricePerPersonCents: number;
  participantCount: number;
}

export interface OfferPricing {
  totalCents: number;
  /** kaufmännisch gerundet; den Rundungsrest trägt der Anteil der Organisatorin (Scheibe 4) */
  perPersonCents: number;
}

export function offerPricing(input: OfferPriceInput): OfferPricing {
  if (!Number.isInteger(input.participantCount) || input.participantCount < 1) {
    throw new RangeError('participantCount muss eine positive ganze Zahl sein');
  }
  const totalCents = input.accommodationPriceCents + input.trainPricePerPersonCents * input.participantCount;
  return { totalCents, perPersonCents: Math.round(totalCents / input.participantCount) };
}

export function isInBudget(perPersonCents: number, budgetPerPersonCents: number): boolean {
  return perPersonCents <= budgetPerPersonCents;
}

/** Vorschlag für Maske 2, wenn nichts ins Budget passt: günstigster Preis p. P., aufgerundet auf volle 10 €. */
export function suggestedBudgetCents(cheapestPerPersonCents: number): number {
  return Math.ceil(cheapestPerPersonCents / BUDGET_STEP_CENTS) * BUDGET_STEP_CENTS;
}

export function priceGuaranteedUntil(createdAt: Date): Date {
  return new Date(createdAt.getTime() + PRICE_GUARANTEE_MINUTES * 60_000);
}

export function isPriceGuaranteed(guaranteedUntil: Date, now: Date): boolean {
  return now.getTime() < guaranteedUntil.getTime();
}

/** Provision einer Buchung (nur Backoffice): Betrag × Provisionssatz, Satz in Basispunkten (1000 = 10 %). */
export function commissionCents(amountCents: number, commissionRateBasisPoints: number): number {
  return Math.round((amountCents * commissionRateBasisPoints) / 10_000);
}
