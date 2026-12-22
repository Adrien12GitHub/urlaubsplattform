/** Drehbuch der geführten Demo: die vier Schritte des Testfalls „Weekend Hamburg“ über die echten Ansichten. */
export type PersonaLogin = 'lena' | 'paul' | 'sofia' | 'mara' | 'katrin';
export type Chapter = 'plan' | 'paymentError' | 'handleCase' | 'finish';
export type Sound = 'click' | 'success' | 'deny' | 'fanfare';

export const PERSONA_NAMES: Record<PersonaLogin, string> = {
  lena: 'Lena Hoffmann',
  paul: 'Paul Thiel',
  sofia: 'Sofía Martínez',
  mara: 'Mara Klein',
  katrin: 'Katrin Berger',
};

/** Was die Regie auf der Seite tut – immer über die echten Bedienelemente, außer `groupPayments`. */
export type Act =
  | { kind: 'click' | 'check' | 'open'; target: string }
  | { kind: 'fill'; target: string; value: string }
  /** Jonas, Mia und Paul bezahlen im Hintergrund (Demo-API) */
  | { kind: 'groupPayments' };

export interface TourStep {
  /** zugleich Schlüssel des Untertitels: `demo.steps.<id>` */
  id: string;
  chapter: Chapter;
  persona: PersonaLogin;
  /** Adresse mit `{trip}`; fehlt sie, spielt der Schritt dort, wohin der vorige geführt hat */
  path?: string;
  /** Hervorgehobenes Element (CSS-Selektor, `{trip}` erlaubt) */
  target: string;
  acts?: readonly Act[];
  /** Daran erkennt die Regie, dass die Aktion gewirkt hat */
  until?: string;
  sound?: Sound;
}

const tour = (name: string) => `[data-tour="${name}"]`;
const TRIP = '/trips/{trip}';

export const TOUR_STEPS: readonly TourStep[] = [
  { id: 'welcome', chapter: 'plan', persona: 'lena', path: '/', target: tour('trip-{trip}') },
  { id: 'newTrip', chapter: 'plan', persona: 'lena', path: '/trips/new', target: tour('new-trip') },
  {
    id: 'vote',
    chapter: 'plan',
    persona: 'paul',
    path: `${TRIP}/vote`,
    target: tour('vote-dates'),
    acts: [
      { kind: 'check', target: `${tour('vote-dates')} input[type="checkbox"]` },
      { kind: 'click', target: tour('vote-save') },
    ],
    until: tour('vote-saved'),
    sound: 'success',
  },
  {
    id: 'closeVote',
    chapter: 'plan',
    persona: 'lena',
    path: `${TRIP}/vote`,
    target: tour('vote-close-panel'),
    acts: [{ kind: 'click', target: tour('vote-close') }],
    until: tour('trip-PLAN_FIXED'),
    sound: 'success',
  },
  {
    id: 'offer',
    chapter: 'plan',
    persona: 'lena',
    path: `${TRIP}/offers`,
    target: tour('offer-Hostel Altona'),
    acts: [{ kind: 'click', target: `${tour('offer-Hostel Altona')} button` }],
    // Reservierung und Zahlungslinks laufen über die Outbox
    until: tour('pay-now'),
    sound: 'success',
  },
  {
    id: 'pay',
    chapter: 'paymentError',
    persona: 'lena',
    path: TRIP,
    target: tour('pay-now'),
    acts: [{ kind: 'click', target: tour('pay-now') }],
    until: tour('pay-submit'),
  },
  {
    id: 'paySubmit',
    chapter: 'paymentError',
    persona: 'lena',
    target: tour('pay-form'),
    acts: [{ kind: 'click', target: tour('pay-submit') }],
    until: tour('pay-succeeded'),
    sound: 'success',
  },
  {
    id: 'groupPays',
    chapter: 'paymentError',
    persona: 'lena',
    path: TRIP,
    target: tour('payments'),
    acts: [{ kind: 'groupPayments' }],
    until: '[data-paid="4"]',
    sound: 'success',
  },
  {
    id: 'sofiaPays',
    chapter: 'paymentError',
    persona: 'sofia',
    path: TRIP,
    target: tour('pay-now'),
    acts: [{ kind: 'click', target: tour('pay-now') }],
    until: tour('pay-submit'),
  },
  {
    id: 'declined',
    chapter: 'paymentError',
    persona: 'sofia',
    target: tour('pay-form'),
    acts: [{ kind: 'click', target: tour('pay-submit') }],
    until: tour('pay-declined'),
    sound: 'deny',
  },
  {
    id: 'report',
    chapter: 'paymentError',
    persona: 'sofia',
    path: TRIP,
    target: tour('report'),
    acts: [
      { kind: 'open', target: tour('report') },
      { kind: 'fill', target: '#report-problem', value: 'My card was declined. Can I pay another way?' },
      { kind: 'click', target: `${tour('report')} button[type="submit"]` },
    ],
    until: tour('report-open'),
    sound: 'success',
  },
  {
    id: 'cases',
    chapter: 'handleCase',
    persona: 'mara',
    path: '/cases',
    target: tour('case-{trip}'),
    acts: [{ kind: 'click', target: `${tour('case-{trip}')} a` }],
    until: tour('case-problem'),
  },
  {
    id: 'dashboard',
    chapter: 'handleCase',
    persona: 'katrin',
    path: '/dashboard',
    target: tour('step-resolveCase'),
    acts: [{ kind: 'click', target: `${tour('step-resolveCase')} button` }],
    until: tour('step-trip-{trip}'),
  },
  {
    id: 'process',
    chapter: 'handleCase',
    persona: 'katrin',
    path: `${TRIP}/process`,
    target: '.bpmn',
  },
  {
    id: 'suggestion',
    chapter: 'finish',
    persona: 'mara',
    path: '/cases/{case}',
    target: tour('suggestion'),
    acts: [{ kind: 'click', target: `${tour('suggestion')} button` }],
    until: tour('case-message'),
    sound: 'success',
  },
  {
    id: 'newLink',
    chapter: 'finish',
    persona: 'sofia',
    path: TRIP,
    target: tour('pay-now'),
    acts: [{ kind: 'click', target: tour('pay-now') }],
    until: tour('pay-submit'),
  },
  {
    id: 'paypal',
    chapter: 'finish',
    persona: 'sofia',
    target: tour('pay-form'),
    acts: [
      { kind: 'check', target: 'input[value="PAYPAL"]' },
      { kind: 'click', target: tour('pay-submit') },
    ],
    until: tour('pay-succeeded'),
    sound: 'success',
  },
  { id: 'booked', chapter: 'finish', persona: 'sofia', path: TRIP, target: tour('trip-BOOKED') },
  {
    id: 'meetingPoint',
    chapter: 'finish',
    persona: 'lena',
    path: `${TRIP}/meeting-point`,
    target: tour('meeting-form'),
    acts: [
      { kind: 'fill', target: '#meeting-place', value: 'Augsburg Hbf, Haupteingang' },
      { kind: 'click', target: `${tour('meeting-form')} button[type="submit"]` },
    ],
    until: tour('meeting-point'),
    sound: 'success',
  },
  {
    id: 'read',
    chapter: 'finish',
    persona: 'sofia',
    path: TRIP,
    target: tour('meeting-now'),
    acts: [{ kind: 'click', target: `${tour('meeting-now')} button` }],
    until: tour('meeting-all-set'),
    sound: 'success',
  },
  {
    id: 'departure',
    chapter: 'finish',
    persona: 'lena',
    path: TRIP,
    target: tour('depart'),
    acts: [{ kind: 'click', target: tour('depart') }],
    until: tour('trip-ALL_ABOARD'),
    sound: 'fanfare',
  },
  {
    id: 'history',
    chapter: 'finish',
    persona: 'katrin',
    path: `${TRIP}/process`,
    target: tour('process-history'),
  },
];

/** Platzhalter `{trip}`, `{case}` … ersetzen */
export function fillPlaceholders(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
