import type { ServiceKind } from '@urlaub/domain';

export interface ReservationRequest {
  /** Gleicher Schlüssel bei Wiederholung → der Partner reserviert nicht doppelt */
  idempotencyKey: string;
  partnerName: string;
  kind: ServiceKind;
  tripNumber: number;
  participantCount: number;
  startDate: string;
  endDate: string;
  amountCents: number;
  /** nur Bahn: Zugbezeichnung für den Beleg */
  train?: string;
}

export type ReservationResult =
  | { outcome: 'reserved'; reference: string; reservedUntil: Date; ticket: string }
  | { outcome: 'rejected'; reason: string };

/** Partner technisch nicht erreichbar (Timeout, 5xx): Der Auftrag wird später wiederholt (A12). */
export class PartnerUnavailableError extends Error {
  constructor(partnerName: string) {
    super(`${partnerName} ist nicht erreichbar`);
    this.name = 'PartnerUnavailableError';
  }
}

/** Schnittstelle zu Unterkunfts- und Bahnpartnern. In dieser App immer simuliert (MockPartnerGateway). */
export interface PartnerGateway {
  /** Verfügbarkeitsprüfung vor „Angebot wählen“ (Maske 2: „ausgebucht“) */
  isAvailable(partnerName: string): Promise<boolean>;
  reserve(request: ReservationRequest): Promise<ReservationResult>;
  /** Reservierung verbindlich machen (Service-Aufgabe „Buchungen bestätigen“, A6). Idempotent je Referenz. */
  confirm(request: { partnerName: string; kind: ServiceKind; reference: string }): Promise<void>;
}

export type PartnerBehaviour = 'ok' | 'reject' | 'unavailable';

/** Fehlerinjektion für Tests und Demo: pro Leistungsart ein Verhalten, dazu ausgebuchte Partner. */
export interface PartnerFaults {
  accommodation: PartnerBehaviour;
  rail: PartnerBehaviour;
  soldOut: string[];
}

export const NO_FAULTS: Readonly<PartnerFaults> = { accommodation: 'ok', rail: 'ok', soldOut: [] };

/** Haltefrist einer Reservierung; passt zur 48-Stunden-Zahlungsfrist im Prozess. */
const HOLD_MS = 48 * 60 * 60 * 1000;

export class MockPartnerGateway implements PartnerGateway {
  readonly faults: PartnerFaults;
  readonly #clock: () => Date;
  readonly #reservations = new Map<string, ReservationResult>();
  #counter = 0;

  constructor(options: { faults?: Partial<PartnerFaults>; clock?: () => Date } = {}) {
    this.faults = { ...NO_FAULTS, soldOut: [], ...options.faults };
    this.#clock = options.clock ?? (() => new Date());
  }

  async isAvailable(partnerName: string): Promise<boolean> {
    return !this.faults.soldOut.includes(partnerName);
  }

  async reserve(request: ReservationRequest): Promise<ReservationResult> {
    const known = this.#reservations.get(request.idempotencyKey);
    if (known) return known;

    const behaviour = request.kind === 'RAIL' ? this.faults.rail : this.faults.accommodation;
    if (behaviour === 'unavailable') throw new PartnerUnavailableError(request.partnerName);

    const result: ReservationResult =
      behaviour === 'reject' || this.faults.soldOut.includes(request.partnerName)
        ? { outcome: 'rejected', reason: 'Keine Kapazität mehr frei' }
        : this.#reserved(request);
    this.#reservations.set(request.idempotencyKey, result);
    return result;
  }

  async confirm(request: { partnerName: string; kind: ServiceKind; reference: string }): Promise<void> {
    const behaviour = request.kind === 'RAIL' ? this.faults.rail : this.faults.accommodation;
    if (behaviour === 'unavailable') throw new PartnerUnavailableError(request.partnerName);
  }

  /** Anzahl tatsächlich angelegter Reservierungen – für Idempotenz-Tests */
  get reservationCount(): number {
    return this.#counter;
  }

  #reserved(request: ReservationRequest): ReservationResult {
    this.#counter += 1;
    const prefix = request.kind === 'RAIL' ? 'NB' : 'UK';
    const reference = `${prefix}-${request.tripNumber}-${String(this.#counter).padStart(4, '0')}`;
    const ticket =
      request.kind === 'RAIL'
        ? `${request.train ?? 'Zug'} · ${request.participantCount} Plätze · ${reference}`
        : `Reservierung ${reference}`;
    return {
      outcome: 'reserved',
      reference,
      reservedUntil: new Date(this.#clock().getTime() + HOLD_MS),
      ticket,
    };
  }
}

/** Liest die Fehlerinjektion aus der Umgebung, z. B. MOCK_PARTNER_FAULTS="rail:unavailable,soldOut:Hotel Hafenblick". */
export function parsePartnerFaults(value: string | undefined): Partial<PartnerFaults> {
  const faults: Partial<PartnerFaults> = {};
  for (const entry of (value ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)) {
    const [key, setting = ''] = entry.split(':').map((part) => part.trim());
    if ((key === 'accommodation' || key === 'rail') && ['ok', 'reject', 'unavailable'].includes(setting)) {
      faults[key] = setting as PartnerBehaviour;
    } else if (key === 'soldOut' && setting) {
      faults.soldOut = [...(faults.soldOut ?? []), setting];
    } else {
      throw new Error(`MOCK_PARTNER_FAULTS: unbekannter Eintrag „${entry}“`);
    }
  }
  return faults;
}
