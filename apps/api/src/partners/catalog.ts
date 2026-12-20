import type { ServiceKind } from '@urlaub/domain';

/**
 * Angebotskatalog (Datenspeicher im BPMN) – Testdaten statt echter Anbieter. Für Hamburg gelten die Werte aus dem
 * Szenario „Weekend Hamburg“ (A17: Hostel Altona + ICE 512 = 575 € für 5 Personen); andere Ziele bekommen einen
 * neutralen Standardkatalog, damit jede Reise vergleichbare Angebote erhält.
 */
export interface PartnerData {
  name: string;
  kind: ServiceKind;
  ratingTenths: number;
  commissionRateBasisPoints: number;
}

export const PARTNERS: readonly PartnerData[] = [
  { name: 'Hostel Altona', kind: 'ACCOMMODATION', ratingTenths: 43, commissionRateBasisPoints: 1_000 },
  { name: 'Pension Elbblick', kind: 'ACCOMMODATION', ratingTenths: 45, commissionRateBasisPoints: 1_200 },
  { name: 'Hotel Hafenblick', kind: 'ACCOMMODATION', ratingTenths: 47, commissionRateBasisPoints: 1_500 },
  { name: 'Stadthostel Mitte', kind: 'ACCOMMODATION', ratingTenths: 40, commissionRateBasisPoints: 1_000 },
  { name: 'Hotel am Markt', kind: 'ACCOMMODATION', ratingTenths: 44, commissionRateBasisPoints: 1_200 },
  { name: 'Nordbahn', kind: 'RAIL', ratingTenths: 41, commissionRateBasisPoints: 500 },
];

/** Zimmerart als Schlüssel; die Oberfläche übersetzt ihn. */
export type RoomKey = 'dorm' | 'family' | 'double';

interface AccommodationProduct {
  partnerName: string;
  room: RoomKey;
  pricePerPersonPerNightCents: number;
}

interface TrainProduct {
  partnerName: string;
  train: string;
  fromStation: string;
  toStation: string;
  departureTime: string;
  arrivalTime: string;
  platform: string;
  pricePerPersonCents: number;
}

/** Alle Personas reisen ab Augsburg (A23). */
const ORIGIN = 'Augsburg Hbf';

const HAMBURG_ACCOMMODATIONS: AccommodationProduct[] = [
  { partnerName: 'Hostel Altona', room: 'dorm', pricePerPersonPerNightCents: 2_850 },
  { partnerName: 'Pension Elbblick', room: 'family', pricePerPersonPerNightCents: 3_400 },
  { partnerName: 'Hotel Hafenblick', room: 'double', pricePerPersonPerNightCents: 4_900 },
];

const DEFAULT_ACCOMMODATIONS: AccommodationProduct[] = [
  { partnerName: 'Stadthostel Mitte', room: 'dorm', pricePerPersonPerNightCents: 3_000 },
  { partnerName: 'Hotel am Markt', room: 'double', pricePerPersonPerNightCents: 4_500 },
];

function trainTo(destination: string): TrainProduct {
  if (isHamburg(destination)) {
    return {
      partnerName: 'Nordbahn',
      train: 'ICE 512',
      fromStation: ORIGIN,
      toStation: 'Hamburg Hbf',
      departureTime: '14:12',
      arrivalTime: '20:05',
      platform: '4',
      pricePerPersonCents: 5_800,
    };
  }
  return {
    partnerName: 'Nordbahn',
    train: 'IC 2014',
    fromStation: ORIGIN,
    toStation: `${destination.trim()} Hbf`,
    departureTime: '10:04',
    arrivalTime: '15:38',
    platform: '2',
    pricePerPersonCents: 4_900,
  };
}

const isHamburg = (destination: string) => destination.trim().toLowerCase() === 'hamburg';

export interface OfferQuote {
  accommodationPartnerName: string;
  room: RoomKey;
  accommodationPriceCents: number;
  train: TrainProduct;
}

/** Je Unterkunft ein Angebot mit der passenden Zugverbindung; Preise für die ganze Gruppe und alle Nächte. */
export function quoteOffers(request: {
  destination: string;
  nights: number;
  participantCount: number;
}): OfferQuote[] {
  const accommodations = isHamburg(request.destination) ? HAMBURG_ACCOMMODATIONS : DEFAULT_ACCOMMODATIONS;
  const train = trainTo(request.destination);
  return accommodations.map((product) => ({
    accommodationPartnerName: product.partnerName,
    room: product.room,
    accommodationPriceCents: product.pricePerPersonPerNightCents * request.participantCount * request.nights,
    train,
  }));
}
