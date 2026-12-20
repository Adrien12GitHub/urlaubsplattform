import { isInBudget, isPriceGuaranteed, offerPricing } from '@urlaub/domain';
import type { Offer, Partner } from '../generated/prisma/client.ts';

/** Angebot für die Oberfläche. Partner nur mit Name und Bewertung – nie mit Provisionssatz (Fußnote ³). */
export interface OfferView {
  id: string;
  accommodation: { name: string; ratingTenths: number };
  room: string;
  train: string;
  trainOperator: string;
  fromStation: string;
  toStation: string;
  departureTime: string;
  arrivalTime: string;
  platform: string;
  totalCents: number;
  perPersonCents: number;
  inBudget: boolean;
  priceGuaranteedUntil: string;
  /** Preisgarantie läuft noch */
  guaranteed: boolean;
  /** Gruppengröße hat sich seit der Berechnung geändert */
  outdated: boolean;
  chosen: boolean;
}

export type OfferWithPartners = Offer & { accommodationPartner: Partner; trainPartner: Partner };

export function toOfferView(
  offer: OfferWithPartners,
  context: { budgetPerPersonCents: number; participantCount: number; now: Date },
): OfferView {
  const pricing = offerPricing(offer);
  return {
    id: offer.id,
    accommodation: {
      name: offer.accommodationPartner.name,
      ratingTenths: offer.accommodationPartner.ratingTenths,
    },
    room: offer.room,
    train: offer.train,
    trainOperator: offer.trainPartner.name,
    fromStation: offer.fromStation,
    toStation: offer.toStation,
    departureTime: offer.departureTime,
    arrivalTime: offer.arrivalTime,
    platform: offer.platform,
    totalCents: pricing.totalCents,
    perPersonCents: pricing.perPersonCents,
    inBudget: isInBudget(pricing.perPersonCents, context.budgetPerPersonCents),
    priceGuaranteedUntil: offer.priceGuaranteedUntil.toISOString(),
    guaranteed: isPriceGuaranteed(offer.priceGuaranteedUntil, context.now),
    outdated: offer.participantCount !== context.participantCount,
    chosen: offer.chosenAt !== null,
  };
}
