import {
  decideTrip,
  type ActionContext,
  type Decision,
  type ParticipationRole,
  type PaymentStatus,
  type TripAction,
  type TripFacts,
  type TripStatus,
} from '@urlaub/domain';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { departsAt } from '../meeting-point/departure-time.ts';

/** Was die Policy über eine Reise wissen muss – aus Sicht der handelnden Person. */
export interface LoadedTrip {
  id: string;
  status: TripStatus;
  voteEndsAt: Date;
  myRole: ParticipationRole | null;
  myParticipationId: string | null;
  offerChosen: boolean;
  myPaymentStatus: PaymentStatus | null;
  departsAt: Date | null;
  meetingPointSent: boolean;
}

const DENIAL_STATUS = { NOT_FOUND: 404, FORBIDDEN: 403, INVALID_STATE: 409 } as const;
const DENIAL_MESSAGE = {
  NOT_FOUND: 'Reise nicht gefunden',
  FORBIDDEN: 'Keine Berechtigung',
  INVALID_STATE: 'Das ist in diesem Status nicht möglich',
} as const;

export function assertAllowed(decision: Decision): void {
  if (!decision.allowed) {
    throw new HttpError(DENIAL_STATUS[decision.reason], DENIAL_MESSAGE[decision.reason], decision.code);
  }
}

export function actorRef(actor: RequestActor) {
  return { accountId: actor.accountId, displayName: actor.displayName };
}

export function toFacts(trip: LoadedTrip): TripFacts {
  return {
    status: trip.status,
    voteEndsAt: trip.voteEndsAt,
    myRole: trip.myRole,
    offerChosen: trip.offerChosen,
    myPaymentStatus: trip.myPaymentStatus,
    departsAt: trip.departsAt,
    meetingPointSent: trip.meetingPointSent,
  };
}

/**
 * Lädt die Fakten einer Reise und fragt die Policy (packages/domain). Alle Dienste rund um eine Reise prüfen
 * Berechtigungen hierüber – so gibt es genau eine Stelle, an der die Rechte-Matrix im Backend greift.
 */
export class TripAccess {
  readonly #db: Db;
  readonly #clock: () => Date;

  constructor(db: Db, clock: () => Date) {
    this.#db = db;
    this.#clock = clock;
  }

  async authorize(actor: RequestActor, tripId: string, action: TripAction): Promise<LoadedTrip> {
    const trip = await this.loadVisible(actor, tripId);
    assertAllowed(this.decide(action, actor, trip));
    return trip;
  }

  /** Fremde oder unbekannte Reisen sind für Kund:innen gleichermaßen „nicht gefunden“ (Fußnote ²). */
  async loadVisible(actor: RequestActor, tripId: string): Promise<LoadedTrip> {
    const trip = await this.#db.trip.findUnique({
      where: { id: tripId },
      select: {
        id: true,
        status: true,
        voteEndsAt: true,
        departureDate: true,
        meetingPointSentAt: true,
        participations: actor.travelerId
          ? { where: { travelerId: actor.travelerId }, select: { id: true, role: true } }
          : { where: { id: { in: [] } }, select: { id: true, role: true } },
        offers: { where: { chosenAt: { not: null } }, select: { departureTime: true }, take: 1 },
        payments: actor.travelerId
          ? { where: { travelerId: actor.travelerId }, select: { status: true } }
          : { where: { id: { in: [] } }, select: { status: true } },
      },
    });
    if (!trip) throw new HttpError(404, 'Reise nicht gefunden');
    const mine = trip.participations[0];
    const loaded: LoadedTrip = {
      id: trip.id,
      status: trip.status,
      voteEndsAt: trip.voteEndsAt,
      myRole: mine?.role ?? null,
      myParticipationId: mine?.id ?? null,
      offerChosen: trip.offers.length > 0,
      myPaymentStatus: trip.payments[0]?.status ?? null,
      departsAt: departsAt(trip),
      meetingPointSent: trip.meetingPointSentAt !== null,
    };
    assertAllowed(this.decide('trip.read', actor, loaded));
    return loaded;
  }

  decide(
    action: TripAction,
    actor: RequestActor,
    trip: LoadedTrip,
    extra: Omit<ActionContext, 'now'> = {},
  ): Decision {
    return decideTrip(action, actor, toFacts(trip), { now: this.#clock(), ...extra });
  }
}
