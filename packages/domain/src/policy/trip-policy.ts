import type { PaymentStatus } from '../payments.ts';
import type { GlobalRole, ParticipationRole } from '../roles.ts';
import type { TripStatus } from '../trip-status.ts';
import { isVoteRunning } from '../voting.ts';

/**
 * Policy für Reise, Teilnahme, Terminvorschlag und Stimme (docs/rechte-matrix.md).
 * Reine Funktionen ohne Datenbank: Die API liefert die Fakten, die Policy entscheidet.
 */
export interface Actor {
  globalRole: GlobalRole | null;
  travelerId: string | null;
}

export interface TripFacts {
  status: TripStatus;
  voteEndsAt: Date;
  /** Rolle der handelnden Person in dieser Reise; null = keine Teilnahme */
  myRole: ParticipationRole | null;
  /** Ein Angebot ist gewählt – ab dann laufen Buchungen für genau diese Gruppe (A22) */
  offerChosen: boolean;
  /** Status des eigenen Anteils; null = keine Zahlung (noch keine Links verschickt oder keine Teilnahme) */
  myPaymentStatus: PaymentStatus | null;
  /** Abfahrt des gewählten Zuges; null, solange kein Angebot gewählt ist */
  departsAt: Date | null;
  /** Die Organisation hat den Treffpunkt verschickt (Aufgabe 8 erledigt) */
  meetingPointSent: boolean;
}

export type TripAction =
  | 'trip.create'
  | 'trip.read'
  | 'trip.delete'
  | 'proposals.read'
  | 'participant.invite'
  | 'participant.remove'
  | 'participant.leave'
  | 'proposal.create'
  | 'proposal.delete'
  | 'vote.cast'
  | 'vote.close'
  | 'vote.reopen'
  | 'activity.add'
  | 'offers.read'
  | 'offers.refresh'
  | 'offer.choose'
  | 'budget.raise'
  | 'bookings.readAmounts'
  | 'payment.readOwn'
  | 'payment.pay'
  | 'payments.readOverview'
  | 'payments.readDetails'
  | 'case.report'
  | 'meetingPoint.set'
  | 'meetingPoint.confirm'
  | 'meetingPoint.readReceipts'
  | 'departure.simulate';

/**
 * NOT_FOUND → 404 (fremde Reise; verrät keine Existenz, Fußnote ²) · FORBIDDEN → 403 (Rolle fehlt) ·
 * INVALID_STATE → 409 (Rolle passt, aber nicht in diesem Status/Zeitpunkt)
 */
export type Denial = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_STATE';
/** `code`: optionaler fachlicher Grund für die Oberfläche (Übersetzung unter errors.) */
export type Decision = { allowed: true } | { allowed: false; reason: Denial; code?: string };

export interface ActionContext {
  now: Date;
  /** proposal.delete: Vorschlag stammt von der handelnden Person */
  ownsProposal?: boolean;
}

const ALLOW: Decision = { allowed: true };
const deny = (reason: Denial): Decision => ({ allowed: false, reason });

/** Teilnahme ändern nur bis „Reise gebucht“ (Fußnote ⁶) – und nicht mehr, sobald für die Gruppe gebucht wird (A22). */
const PARTICIPATION_OPEN: readonly TripStatus[] = ['PLANNING', 'PLAN_FIXED'];
const participationOpen = (trip: TripFacts) => PARTICIPATION_OPEN.includes(trip.status) && !trip.offerChosen;

/** Angebote vergleichen (Aufgabe 5) ist dran: Reiseplan steht, noch kein Angebot gewählt. */
const comparingOffers = (trip: TripFacts) => trip.status === 'PLAN_FIXED' && !trip.offerChosen;

export function decideTripCreate(actor: Actor): Decision {
  return actor.travelerId && !actor.globalRole ? ALLOW : deny('FORBIDDEN');
}

export function decideTrip(
  action: TripAction,
  actor: Actor,
  trip: TripFacts,
  context: ActionContext,
): Decision {
  if (action === 'trip.create') return decideTripCreate(actor);

  // Backoffice und Agent: lesen Reise, Angebote und Buchungen (R); Terminvorschläge nur der Agent.
  if (actor.globalRole) {
    const isAgent = actor.globalRole === 'PLATFORM_AGENT';
    switch (action) {
      case 'trip.read':
      case 'offers.read':
      case 'bookings.readAmounts':
      case 'payments.readOverview':
      case 'payments.readDetails':
      case 'meetingPoint.readReceipts':
        // Zahlung: R für Backoffice und Agent – inklusive Zahlart und Betrag, um Probleme zu klären
        return ALLOW;
      case 'proposals.read':
        return isAgent ? ALLOW : deny('FORBIDDEN');
      case 'offers.refresh':
        // Angebot: CRUD nur für die Plattform (Agent)
        return isAgent ? (comparingOffers(trip) ? ALLOW : deny('INVALID_STATE')) : deny('FORBIDDEN');
      default:
        return deny('FORBIDDEN');
    }
  }

  // Kund:innen sehen nur Reisen mit eigener Teilnahme (Fußnote ²).
  if (!trip.myRole) return deny('NOT_FOUND');
  const isOrganizer = trip.myRole === 'ORGANIZER';
  const planning = trip.status === 'PLANNING';
  const voteRunning = planning && isVoteRunning(trip.voteEndsAt, context.now);
  const when = (ok: boolean): Decision => (ok ? ALLOW : deny('INVALID_STATE'));

  switch (action) {
    case 'trip.read':
    case 'proposals.read':
      return ALLOW;
    case 'trip.delete':
      return isOrganizer ? when(planning) : deny('FORBIDDEN');
    case 'participant.invite':
    case 'participant.remove':
      return isOrganizer ? when(participationOpen(trip)) : deny('FORBIDDEN');
    case 'participant.leave':
      // Die Organisatorin kann nicht austreten (Fußnote ⁶).
      return isOrganizer ? deny('FORBIDDEN') : when(participationOpen(trip));
    case 'proposal.create':
    case 'vote.cast':
      return when(voteRunning);
    case 'proposal.delete':
      // Mitreisende nur eigene Vorschläge (Fußnote ⁷), Organisator/in alle (CRUD).
      if (!isOrganizer && !context.ownsProposal) return deny('FORBIDDEN');
      return when(voteRunning);
    case 'vote.close':
      return isOrganizer ? when(planning) : deny('FORBIDDEN');
    case 'vote.reopen':
      return isOrganizer ? when(planning && !isVoteRunning(trip.voteEndsAt, context.now)) : deny('FORBIDDEN');
    case 'activity.add':
      // Aufgabe 4 gehört der ganzen Reisegruppe (Lane „Reisegruppe“, A20).
      return when(planning);
    case 'offers.read':
    case 'bookings.readAmounts':
      // Mitreisende sehen nur das gewählte Angebot (⁸) und von Buchungen Status und Tickets, keine Beträge (¹⁰).
      return isOrganizer ? ALLOW : deny('FORBIDDEN');
    case 'offers.refresh':
    case 'offer.choose':
    case 'budget.raise':
      // Aufgabe 5 und Gateway „Preislich in Ordnung?“ gehören der Organisatorin (A9).
      return isOrganizer ? when(comparingOffers(trip)) : deny('FORBIDDEN');
    case 'payment.readOwn':
      return ALLOW;
    case 'payment.pay':
      // Eigenen Anteil bezahlen, solange er offen ist – unabhängig vom Reisestatus (A18).
      return when(trip.myPaymentStatus === 'OPEN');
    case 'payments.readOverview':
      // Organisator/in sieht, wer bezahlt hat – ohne Zahlungsdetails (¹¹).
      return isOrganizer ? ALLOW : deny('FORBIDDEN');
    case 'payments.readDetails':
      return deny('FORBIDDEN');
    case 'case.report':
      // „Problem melden“ ab der Buchung bis zur Abreise; den Fall legt die Plattform an (Kund:innen: Fall –).
      return when(trip.offerChosen && (trip.status === 'PLAN_FIXED' || trip.status === 'BOOKED'));
    case 'meetingPoint.set':
      // Aufgabe 8, auch nachträglich ändern: nur Organisator/in, ab „Reise gebucht“ und vor der Abfahrt.
      return isOrganizer
        ? when(trip.status === 'BOOKED' && trip.departsAt !== null && context.now < trip.departsAt)
        : deny('FORBIDDEN');
    case 'meetingPoint.confirm':
      // „Gelesen“ – jede Person nur für die eigene Teilnahme
      return when(trip.status === 'BOOKED' && trip.meetingPointSent);
    case 'meetingPoint.readReceipts':
      return isOrganizer ? ALLOW : deny('FORBIDDEN');
    case 'departure.simulate':
      // Nur im Demo-Modus erreichbar (A10); auch dort ausschließlich die Organisatorin.
      return isOrganizer ? when(trip.status === 'BOOKED' && trip.meetingPointSent) : deny('FORBIDDEN');
  }
}
