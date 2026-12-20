import type { Denial, TripAction, TripFacts } from './trip-policy.ts';
import type { Actor } from './trip-policy.ts';

/**
 * Jede Zelle der Rechte-Matrix für Reise · Teilnahme · Terminvorschlag (Scheibe 2) als Testfall:
 * Rolle × Aktion × Situation → erlaubt oder Grund der Ablehnung. Die API-Tests nutzen dieselbe Tabelle.
 */
export type MatrixRole =
  'ORGANIZER' | 'TRAVELER' | 'OUTSIDER' | 'BOOKING_STAFF' | 'BOOKING_LEAD' | 'PLATFORM_AGENT';
export type Situation = 'voteRunning' | 'voteEnded' | 'planFixed' | 'booked';

export interface MatrixCase {
  role: MatrixRole;
  action: Exclude<TripAction, 'trip.create'>;
  situation: Situation;
  ownsProposal?: boolean;
  expected: 'ALLOW' | Denial;
}

export const NOW = new Date('2027-01-10T12:00:00Z');

export function actorFor(role: MatrixRole): Actor {
  if (role === 'BOOKING_STAFF' || role === 'BOOKING_LEAD' || role === 'PLATFORM_AGENT') {
    return { globalRole: role, travelerId: null };
  }
  return { globalRole: null, travelerId: `traveler-${role}` };
}

export function tripFor(role: MatrixRole, situation: Situation): TripFacts {
  const status = situation === 'planFixed' ? 'PLAN_FIXED' : situation === 'booked' ? 'BOOKED' : 'PLANNING';
  const voteEndsAt = new Date(NOW.getTime() + (situation === 'voteRunning' ? 1 : -1) * 3_600_000);
  const myRole = role === 'ORGANIZER' ? 'ORGANIZER' : role === 'TRAVELER' ? 'TRAVELER' : null;
  return { status, voteEndsAt, myRole };
}

const STAFF: MatrixRole[] = ['BOOKING_STAFF', 'BOOKING_LEAD'];
const WRITES: MatrixCase['action'][] = [
  'trip.delete',
  'participant.invite',
  'participant.remove',
  'participant.leave',
  'proposal.create',
  'proposal.delete',
  'vote.cast',
  'vote.close',
  'vote.reopen',
  'activity.add',
];

export const MATRIX_CASES: MatrixCase[] = [
  // Lesen: Reise (R² für Kund:innen, R für Backoffice/Agent), Terminvorschläge (– für Backoffice)
  { role: 'ORGANIZER', action: 'trip.read', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'trip.read', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'OUTSIDER', action: 'trip.read', situation: 'voteRunning', expected: 'NOT_FOUND' },
  ...STAFF.map((role): MatrixCase => ({
    role,
    action: 'trip.read',
    situation: 'voteRunning',
    expected: 'ALLOW',
  })),
  { role: 'PLATFORM_AGENT', action: 'trip.read', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'proposals.read', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'OUTSIDER', action: 'proposals.read', situation: 'voteRunning', expected: 'NOT_FOUND' },
  ...STAFF.map((role): MatrixCase => ({
    role,
    action: 'proposals.read',
    situation: 'voteRunning',
    expected: 'FORBIDDEN',
  })),
  { role: 'PLATFORM_AGENT', action: 'proposals.read', situation: 'voteRunning', expected: 'ALLOW' },

  // Reise löschen: nur Organisator/in, nur „In Planung“ (⁵)
  { role: 'ORGANIZER', action: 'trip.delete', situation: 'voteEnded', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'trip.delete', situation: 'planFixed', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'trip.delete', situation: 'voteRunning', expected: 'FORBIDDEN' },

  // Teilnahme (⁶): einladen/entfernen Organisator/in, austreten Mitreisende, bis „Reise gebucht“
  { role: 'ORGANIZER', action: 'participant.invite', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'participant.invite', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'participant.invite', situation: 'booked', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'participant.invite', situation: 'voteRunning', expected: 'FORBIDDEN' },
  { role: 'ORGANIZER', action: 'participant.remove', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'participant.remove', situation: 'voteRunning', expected: 'FORBIDDEN' },
  { role: 'TRAVELER', action: 'participant.leave', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'participant.leave', situation: 'booked', expected: 'INVALID_STATE' },
  { role: 'ORGANIZER', action: 'participant.leave', situation: 'voteRunning', expected: 'FORBIDDEN' },

  // Terminvorschläge und Stimmen (⁷): nur solange die Abstimmung läuft
  { role: 'TRAVELER', action: 'proposal.create', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'proposal.create', situation: 'voteEnded', expected: 'INVALID_STATE' },
  { role: 'ORGANIZER', action: 'proposal.create', situation: 'planFixed', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'vote.cast', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'vote.cast', situation: 'voteEnded', expected: 'INVALID_STATE' },
  { role: 'OUTSIDER', action: 'vote.cast', situation: 'voteRunning', expected: 'NOT_FOUND' },
  {
    role: 'TRAVELER',
    action: 'proposal.delete',
    situation: 'voteRunning',
    ownsProposal: true,
    expected: 'ALLOW',
  },
  { role: 'TRAVELER', action: 'proposal.delete', situation: 'voteRunning', expected: 'FORBIDDEN' },
  {
    role: 'TRAVELER',
    action: 'proposal.delete',
    situation: 'voteEnded',
    ownsProposal: true,
    expected: 'INVALID_STATE',
  },
  { role: 'ORGANIZER', action: 'proposal.delete', situation: 'voteRunning', expected: 'ALLOW' },

  // Abstimmung schließen (Gateway „Ja“) und neu öffnen (Gateway „Nein“) – nur Organisator/in (A8)
  { role: 'ORGANIZER', action: 'vote.close', situation: 'voteRunning', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'vote.close', situation: 'voteEnded', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'vote.close', situation: 'planFixed', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'vote.close', situation: 'voteEnded', expected: 'FORBIDDEN' },
  { role: 'ORGANIZER', action: 'vote.reopen', situation: 'voteEnded', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'vote.reopen', situation: 'voteRunning', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'vote.reopen', situation: 'voteEnded', expected: 'FORBIDDEN' },

  // Aktivitäten (Aufgabe 4, Reisegruppe)
  { role: 'TRAVELER', action: 'activity.add', situation: 'voteEnded', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'activity.add', situation: 'planFixed', expected: 'INVALID_STATE' },

  // Backoffice und Agent schreiben in Scheibe 2 nichts
  ...[...STAFF, 'PLATFORM_AGENT' as const].flatMap((role) =>
    WRITES.map((action): MatrixCase => ({ role, action, situation: 'voteRunning', expected: 'FORBIDDEN' })),
  ),
];
