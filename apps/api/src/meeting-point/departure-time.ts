import { departureInstant, type Departure } from '@urlaub/domain';

interface BookedTrip {
  departureDate: Date | null;
  offers: readonly { departureTime: string }[];
}

/** Abreisetag und Abfahrtszeit des gewählten Zuges; `offers` enthält nur das gewählte Angebot */
export function departureOf(trip: BookedTrip): Departure | null {
  const time = trip.offers[0]?.departureTime;
  if (!trip.departureDate || !time) return null;
  return { date: trip.departureDate.toISOString().slice(0, 10), time };
}

export function departsAt(trip: BookedTrip): Date | null {
  const departure = departureOf(trip);
  return departure && departureInstant(departure);
}
