import type { Denial, TripAction, TripFacts } from './trip-policy.ts';
import type { Actor } from './trip-policy.ts';
import type { PaymentStatus } from '../payments.ts';

/**
 * Jede Zelle der Rechte-Matrix für Reise · Teilnahme · Terminvorschlag (Scheibe 2) als Testfall:
 * Rolle × Aktion × Situation → erlaubt oder Grund der Ablehnung. Die API-Tests nutzen dieselbe Tabelle.
 */
export type MatrixRole =
  'ORGANIZER' | 'TRAVELER' | 'OUTSIDER' | 'BOOKING_STAFF' | 'BOOKING_LEAD' | 'PLATFORM_AGENT';
export type Situation =
  | 'voteRunning'
  | 'voteEnded'
  | 'planFixed'
  | 'offerChosen'
  | 'paymentOpen'
  | 'paymentDeclined'
  | 'booked'
  | 'meetingPointSent'
  | 'departed'
  | 'allAboard';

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

const SITUATION_FACTS: Record<
  Situation,
  Pick<TripFacts, 'status' | 'offerChosen'> & {
    payment: PaymentStatus | null;
    meetingPointSent?: boolean;
    departed?: boolean;
  }
> = {
  voteRunning: { status: 'PLANNING', offerChosen: false, payment: null },
  voteEnded: { status: 'PLANNING', offerChosen: false, payment: null },
  planFixed: { status: 'PLAN_FIXED', offerChosen: false, payment: null },
  offerChosen: { status: 'PLAN_FIXED', offerChosen: true, payment: null },
  paymentOpen: { status: 'PLAN_FIXED', offerChosen: true, payment: 'OPEN' },
  paymentDeclined: { status: 'PLAN_FIXED', offerChosen: true, payment: 'DECLINED' },
  booked: { status: 'BOOKED', offerChosen: true, payment: 'PAID' },
  meetingPointSent: { status: 'BOOKED', offerChosen: true, payment: 'PAID', meetingPointSent: true },
  // Zug ist abgefahren, die Plattform hat Aufgabe 9 aber noch nicht geschlossen
  departed: { status: 'BOOKED', offerChosen: true, payment: 'PAID', meetingPointSent: true, departed: true },
  allAboard: {
    status: 'ALL_ABOARD',
    offerChosen: true,
    payment: 'PAID',
    meetingPointSent: true,
    departed: true,
  },
};

export function tripFor(role: MatrixRole, situation: Situation): TripFacts {
  const { status, offerChosen, payment, meetingPointSent = false, departed } = SITUATION_FACTS[situation];
  const voteEndsAt = new Date(NOW.getTime() + (situation === 'voteRunning' ? 1 : -1) * 3_600_000);
  const myRole = role === 'ORGANIZER' ? 'ORGANIZER' : role === 'TRAVELER' ? 'TRAVELER' : null;
  return {
    status,
    voteEndsAt,
    myRole,
    offerChosen,
    myPaymentStatus: myRole ? payment : null,
    departsAt: offerChosen ? new Date(NOW.getTime() + (departed ? -1 : 48) * 3_600_000) : null,
    meetingPointSent,
  };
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

  // Angebote (Scheibe 3): Organisator/in vergleicht und wählt (Aufgabe 5); Mitreisende sehen nur das gewählte (⁸)
  { role: 'ORGANIZER', action: 'offers.read', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'offers.read', situation: 'planFixed', expected: 'FORBIDDEN' },
  { role: 'OUTSIDER', action: 'offers.read', situation: 'planFixed', expected: 'NOT_FOUND' },
  ...[...STAFF, 'PLATFORM_AGENT' as const].map((role): MatrixCase => ({
    role,
    action: 'offers.read',
    situation: 'planFixed',
    expected: 'ALLOW',
  })),
  { role: 'ORGANIZER', action: 'offers.refresh', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'offers.refresh', situation: 'voteEnded', expected: 'INVALID_STATE' },
  { role: 'PLATFORM_AGENT', action: 'offers.refresh', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'PLATFORM_AGENT', action: 'offers.refresh', situation: 'offerChosen', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'offers.refresh', situation: 'planFixed', expected: 'FORBIDDEN' },
  { role: 'ORGANIZER', action: 'offer.choose', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'offer.choose', situation: 'offerChosen', expected: 'INVALID_STATE' },
  { role: 'ORGANIZER', action: 'offer.choose', situation: 'voteRunning', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'offer.choose', situation: 'planFixed', expected: 'FORBIDDEN' },
  { role: 'OUTSIDER', action: 'offer.choose', situation: 'planFixed', expected: 'NOT_FOUND' },
  { role: 'ORGANIZER', action: 'budget.raise', situation: 'planFixed', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'budget.raise', situation: 'offerChosen', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'budget.raise', situation: 'planFixed', expected: 'FORBIDDEN' },

  // Buchung: Beträge sehen Organisator/in und Backoffice, Mitreisende nur Status und Tickets (¹⁰)
  { role: 'ORGANIZER', action: 'bookings.readAmounts', situation: 'offerChosen', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'bookings.readAmounts', situation: 'offerChosen', expected: 'FORBIDDEN' },
  { role: 'BOOKING_STAFF', action: 'bookings.readAmounts', situation: 'offerChosen', expected: 'ALLOW' },

  // Sobald gebucht wird, ist die Gruppe fest (A22)
  { role: 'ORGANIZER', action: 'participant.invite', situation: 'offerChosen', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'participant.leave', situation: 'offerChosen', expected: 'INVALID_STATE' },

  // Zahlung (¹¹): eigener Anteil für alle, bezahlen nur solange offen (A18); wer bezahlt hat, sieht die Organisatorin
  { role: 'TRAVELER', action: 'payment.readOwn', situation: 'paymentOpen', expected: 'ALLOW' },
  { role: 'OUTSIDER', action: 'payment.readOwn', situation: 'paymentOpen', expected: 'NOT_FOUND' },
  { role: 'TRAVELER', action: 'payment.pay', situation: 'paymentOpen', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'payment.pay', situation: 'paymentOpen', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'payment.pay', situation: 'offerChosen', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'payment.pay', situation: 'paymentDeclined', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'payment.pay', situation: 'booked', expected: 'INVALID_STATE' },
  { role: 'OUTSIDER', action: 'payment.pay', situation: 'paymentOpen', expected: 'NOT_FOUND' },
  { role: 'ORGANIZER', action: 'payments.readOverview', situation: 'paymentOpen', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'payments.readOverview', situation: 'paymentOpen', expected: 'FORBIDDEN' },
  { role: 'ORGANIZER', action: 'payments.readDetails', situation: 'paymentOpen', expected: 'FORBIDDEN' },
  { role: 'TRAVELER', action: 'payments.readDetails', situation: 'paymentOpen', expected: 'FORBIDDEN' },
  ...[...STAFF, 'PLATFORM_AGENT' as const].flatMap((role) => [
    { role, action: 'payments.readOverview', situation: 'paymentOpen', expected: 'ALLOW' } as MatrixCase,
    { role, action: 'payments.readDetails', situation: 'paymentOpen', expected: 'ALLOW' } as MatrixCase,
    // Zahlung anlegen (C¹¹) nur Kund:innen – für sich selbst
    { role, action: 'payment.pay', situation: 'paymentOpen', expected: 'FORBIDDEN' } as MatrixCase,
  ]),

  // Problem melden (Szenario „Zahlungsfehler“): ab der Buchung, nur Kund:innen der Reise
  { role: 'TRAVELER', action: 'case.report', situation: 'paymentDeclined', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'case.report', situation: 'booked', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'case.report', situation: 'planFixed', expected: 'INVALID_STATE' },
  { role: 'OUTSIDER', action: 'case.report', situation: 'paymentOpen', expected: 'NOT_FOUND' },
  ...[...STAFF, 'PLATFORM_AGENT' as const].map((role): MatrixCase => ({
    role,
    action: 'case.report',
    situation: 'paymentOpen',
    expected: 'FORBIDDEN',
  })),

  // Treffpunkt (Aufgabe 8): nur Organisator/in, nur „Reise gebucht“ und vor der Abfahrt – auch zum Ändern
  { role: 'ORGANIZER', action: 'meetingPoint.set', situation: 'booked', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'meetingPoint.set', situation: 'meetingPointSent', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'meetingPoint.set', situation: 'paymentOpen', expected: 'INVALID_STATE' },
  { role: 'ORGANIZER', action: 'meetingPoint.set', situation: 'departed', expected: 'INVALID_STATE' },
  { role: 'ORGANIZER', action: 'meetingPoint.set', situation: 'allAboard', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'meetingPoint.set', situation: 'booked', expected: 'FORBIDDEN' },
  { role: 'OUTSIDER', action: 'meetingPoint.set', situation: 'booked', expected: 'NOT_FOUND' },
  // „Gelesen“ hängt an der eigenen Teilnahme; wer noch nicht gelesen hat, sieht nur die Organisatorin
  { role: 'TRAVELER', action: 'meetingPoint.confirm', situation: 'meetingPointSent', expected: 'ALLOW' },
  { role: 'TRAVELER', action: 'meetingPoint.confirm', situation: 'booked', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'meetingPoint.confirm', situation: 'allAboard', expected: 'INVALID_STATE' },
  { role: 'OUTSIDER', action: 'meetingPoint.confirm', situation: 'meetingPointSent', expected: 'NOT_FOUND' },
  {
    role: 'ORGANIZER',
    action: 'meetingPoint.readReceipts',
    situation: 'meetingPointSent',
    expected: 'ALLOW',
  },
  {
    role: 'TRAVELER',
    action: 'meetingPoint.readReceipts',
    situation: 'meetingPointSent',
    expected: 'FORBIDDEN',
  },
  // „Abfahrt simulieren“ (nur Demo-Modus, A10)
  { role: 'ORGANIZER', action: 'departure.simulate', situation: 'meetingPointSent', expected: 'ALLOW' },
  { role: 'ORGANIZER', action: 'departure.simulate', situation: 'booked', expected: 'INVALID_STATE' },
  { role: 'TRAVELER', action: 'departure.simulate', situation: 'meetingPointSent', expected: 'FORBIDDEN' },
  ...[...STAFF, 'PLATFORM_AGENT' as const].flatMap((role) => [
    ...(['meetingPoint.set', 'meetingPoint.confirm', 'departure.simulate'] as const).map(
      (action): MatrixCase => ({ role, action, situation: 'meetingPointSent', expected: 'FORBIDDEN' }),
    ),
    {
      role,
      action: 'meetingPoint.readReceipts',
      situation: 'meetingPointSent',
      expected: 'ALLOW',
    } as MatrixCase,
  ]),

  // Backoffice und Agent ändern Reise, Teilnahme und Abstimmung nicht; Angebote wählen nur Kund:innen
  ...[...STAFF, 'PLATFORM_AGENT' as const].flatMap((role) =>
    (['offer.choose', 'budget.raise'] as const).map((action): MatrixCase => ({
      role,
      action,
      situation: 'planFixed',
      expected: 'FORBIDDEN',
    })),
  ),
  ...STAFF.map((role): MatrixCase => ({
    role,
    action: 'offers.refresh',
    situation: 'planFixed',
    expected: 'FORBIDDEN',
  })),
  ...[...STAFF, 'PLATFORM_AGENT' as const].flatMap((role) =>
    WRITES.map((action): MatrixCase => ({ role, action, situation: 'voteRunning', expected: 'FORBIDDEN' })),
  ),
];
