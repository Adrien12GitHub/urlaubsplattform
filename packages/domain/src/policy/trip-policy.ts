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
  | 'activity.add';

/**
 * NOT_FOUND → 404 (fremde Reise; verrät keine Existenz, Fußnote ²) · FORBIDDEN → 403 (Rolle fehlt) ·
 * INVALID_STATE → 409 (Rolle passt, aber nicht in diesem Status/Zeitpunkt)
 */
export type Denial = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_STATE';
export type Decision = { allowed: true } | { allowed: false; reason: Denial };

export interface ActionContext {
  now: Date;
  /** proposal.delete: Vorschlag stammt von der handelnden Person */
  ownsProposal?: boolean;
}

const ALLOW: Decision = { allowed: true };
const deny = (reason: Denial): Decision => ({ allowed: false, reason });

/** Teilnahme ändern nur bis „Reise gebucht“ (Fußnote ⁶) */
const PARTICIPATION_OPEN: readonly TripStatus[] = ['PLANNING', 'PLAN_FIXED'];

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

  // Backoffice und Agent: lesen Reise (R), keine Terminvorschläge (–) außer Agent (R), schreiben hier nichts.
  if (actor.globalRole) {
    if (action === 'trip.read') return ALLOW;
    if (action === 'proposals.read') return actor.globalRole === 'PLATFORM_AGENT' ? ALLOW : deny('FORBIDDEN');
    return deny('FORBIDDEN');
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
      return isOrganizer ? when(PARTICIPATION_OPEN.includes(trip.status)) : deny('FORBIDDEN');
    case 'participant.leave':
      // Die Organisatorin kann nicht austreten (Fußnote ⁶).
      return isOrganizer ? deny('FORBIDDEN') : when(PARTICIPATION_OPEN.includes(trip.status));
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
  }
}
