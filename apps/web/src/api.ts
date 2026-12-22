import type {
  BookingStatus,
  CaseSource,
  ConfirmationTime,
  DashboardRange,
  PaymentSuccess,
  ProcessStepKey,
  StepStatistic,
  ServiceKind,
  CreateTripInput,
  CurrentStep,
  Language,
  ParticipationRole,
  PaymentMethod,
  PaymentStatus,
  ProposalTally,
  TripStatus,
} from '@urlaub/domain';

import { ApiError, type InputIssue } from './api-error.ts';
import { sendOnce } from './commands.ts';

export { ApiError, type InputIssue };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
  });
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = body as { error?: string; issues?: InputIssue[]; code?: string } | null;
    throw new ApiError(
      response.status,
      error?.error ?? response.statusText,
      error?.issues ?? [],
      error?.code,
    );
  }
  return body as T;
}

/** Schreibendes Kommando: genau einmal, auch bei Doppelklick und Netzfehlern (Header `Idempotency-Key`) */
function send<T = unknown>(method: string, path: string, payload?: unknown): Promise<T> {
  const body = JSON.stringify(payload ?? {});
  return sendOnce(`${method} ${path} ${body}`, (key) =>
    request<T>(path, { method, body, headers: { 'idempotency-key': key } }),
  );
}

export interface Persona {
  login: string;
  displayName: string;
  globalRole: string | null;
}

export interface CurrentUser {
  id: string;
  login: string;
  displayName: string;
  globalRole: string | null;
  language: Language;
}

export interface TripSummary {
  id: string;
  number: number;
  title: string;
  destination: string;
  status: TripStatus;
  myRole: ParticipationRole;
  participantCount: number;
  departureDate: string | null;
  returnDate: string | null;
}

export type TripCommand =
  | 'trip.delete'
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
  | 'offer.choose'
  | 'budget.raise'
  | 'payment.pay'
  | 'case.report'
  | 'meetingPoint.set'
  | 'meetingPoint.confirm'
  | 'departure.simulate';

export interface TripDetail extends Omit<TripSummary, 'myRole'> {
  myRole: ParticipationRole | null;
  budgetPerPersonCents: number;
  voteEndsAt: string;
  voteRunning: boolean;
  activities: string[];
  participants: { id: string; name: string; role: ParticipationRole; isMe: boolean }[];
  proposals: (ProposalTally & { createdByMe: boolean })[] | null;
  leadingProposalId: string | null;
  currentStep: CurrentStep | null;
  processVersion: number;
  chosenOffer: Offer | null;
  bookings: Booking[];
  /** eigener Anteil; null, solange keine Zahlungslinks verschickt sind */
  myPayment: OwnPayment | null;
  /** wer hat bezahlt – nur Organisation und Backoffice */
  payments: PaymentOverviewEntry[] | null;
  /** eigene Problemmeldung – nur, ob sich jemand kümmert */
  myReport: { status: 'OPEN' | 'RESOLVED'; reportedAt: string } | null;
  /** Treffpunkt, sobald er verschickt ist */
  meetingPoint: MeetingPoint | null;
  can: Record<TripCommand, boolean>;
  history: { at: string; actorName: string; action: string; details: Record<string, unknown> | null }[];
}

export interface MeetingPoint {
  place: string;
  time: string;
  message: string | null;
  reminderMinutes: number | null;
  revision: number;
  readByMe: boolean | null;
  /** wer hat gelesen – nur Organisation und Backoffice */
  readers: { name: string; isMe: boolean; read: boolean }[] | null;
}

export interface Offer {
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
  guaranteed: boolean;
  outdated: boolean;
  chosen: boolean;
}

export interface Booking {
  kind: ServiceKind;
  status: BookingStatus;
  partnerName: string;
  reservedUntil: string | null;
  ticket: { reference: string; train?: string; seats?: number } | null;
  amountCents?: number;
}

export interface OwnPayment {
  amountCents: number;
  status: PaymentStatus;
  method: PaymentMethod | null;
  payUrl: string | null;
}

export interface PaymentOverviewEntry {
  name: string;
  isMe: boolean;
  status: PaymentStatus;
  method?: PaymentMethod | null;
  amountCents?: number;
}

/** Zahlseite des simulierten Zahlungsdienstes */
export interface PaymentLinkView {
  amountCents: number;
  description: string;
  language: Language;
  open: boolean;
  returnUrl: string;
  methods: PaymentMethod[];
}

export type TestCard = 'success' | 'decline';

export interface OfferList {
  offers: Offer[];
  suggestedBudgetCents: number | null;
}

export type CaseStatus = 'OPEN' | 'RETRYING' | 'WAITING_FOR_PARTNER' | 'RESOLVED';
export type { CaseSource } from '@urlaub/domain';
export type ApprovalStatus = 'REQUESTED' | 'GRANTED' | 'REJECTED';

/** Zeile in Maske 4 „Offene Fälle“ */
export interface CaseRow {
  id: string;
  number: number;
  status: CaseStatus;
  source: CaseSource;
  problem: string;
  createdAt: string;
  trip: {
    id: string;
    number: number;
    title: string;
    destination: string;
    departureDate: string | null;
    participantCount: number;
  };
  payments: { paid: number; declined: number; total: number };
}

export interface ApprovalView {
  id: string;
  caseId: string;
  caseNumber: number;
  trip: { id: string; number: number; title: string; destination: string };
  reason: string;
  status: ApprovalStatus;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  payments: { paid: number; total: number };
  decision: { allowed: true } | { allowed: false; code: string };
}

/** Fallansicht (nur Backoffice) – mit internen Notizen */
export interface CaseDetail extends CaseRow {
  reportedBy: { name: string; language: Language } | null;
  currentStep: CurrentStep | null;
  awaitingResolution: boolean;
  paymentList: {
    id: string;
    name: string;
    language: Language;
    status: PaymentStatus;
    method: PaymentMethod | null;
    amountCents: number;
  }[];
  bookings: { kind: ServiceKind; status: BookingStatus; partnerName: string; reservedUntil: string | null }[];
  notes: { authorName: string; text: string; at: string }[];
  approvals: ApprovalView[];
  /** Vorschläge des Buchungs-Agenten: „Zahlungslink neu senden“ */
  suggestions: { id: string; name: string; language: Language }[];
  history: { at: string; actorName: string; action: string; details: Record<string, unknown> | null }[];
  can: Record<'note' | 'resolve' | 'resendLink' | 'requestApproval' | 'acceptSuggestion', boolean>;
}

interface TripRef {
  id: string;
  number: number;
  title: string;
  destination: string;
  departureDate: string | null;
}

export type OpenException = { id: string; caseNumber: number; since: string; trip: TripRef } & (
  { kind: 'approval' } | { kind: 'case'; status: CaseStatus; source: CaseSource }
);

/** Dashboard der Prozessverantwortung */
export interface Dashboard {
  asOf: string;
  days: DashboardRange;
  steps: StepStatistic[];
  payments: PaymentSuccess & { target: number };
  confirmation: ConfirmationTime & { targetMs: number };
  exceptions: OpenException[];
}

/** Einzelfall: Prozessstand und Verlauf (nur Backoffice) */
export interface TripProcess {
  trip: TripRef & { status: TripStatus };
  activeSteps: string[];
  currentStep: CurrentStep | null;
  stays: { elementId: string; step: ProcessStepKey; enteredAt: string; leftAt: string | null }[];
  history: {
    at: string;
    actorName: string;
    actorRole: string;
    action: string;
    details: Record<string, unknown> | null;
  }[];
}

const trip = (id: string) => `/api/trips/${encodeURIComponent(id)}`;

export const api = {
  /** Demo-Modus (nur mit DEMO_MODE am Server) */
  demo: () => request<{ enabled: boolean }>('/api/demo'),
  startTour: () => request<{ tripId: string }>('/api/demo/tour', { method: 'POST' }),
  payGroupShares: (tripId: string) =>
    request<{ open: number }>(`/api/demo/tour/${tripId}/group-payments`, { method: 'POST' }),
  resetDemo: () => request<null>('/api/demo/reset', { method: 'POST' }),

  personas: () => request<{ personas: Persona[] }>('/api/auth/personas').then((r) => r.personas),
  me: () => request<{ user: CurrentUser }>('/api/auth/me').then((r) => r.user),
  login: (login: string) => send('POST', '/api/auth/login', { login }),
  logout: () => send('POST', '/api/auth/logout'),

  trips: () => request<{ trips: TripSummary[] }>('/api/trips').then((r) => r.trips),
  trip: (id: string) => request<{ trip: TripDetail }>(trip(id)).then((r) => r.trip),
  createTrip: (input: CreateTripInput) => send<{ id: string }>('POST', '/api/trips', input),
  deleteTrip: (id: string) => send('DELETE', trip(id)),
  invite: (id: string, person: { name: string; email: string; language: Language }) =>
    send('POST', `${trip(id)}/participants`, person),
  removeParticipant: (id: string, participationId: string) =>
    send('DELETE', `${trip(id)}/participants/${participationId}`),
  addProposal: (id: string, range: { startDate: string; endDate: string }) =>
    send('POST', `${trip(id)}/proposals`, range),
  deleteProposal: (id: string, proposalId: string) => send('DELETE', `${trip(id)}/proposals/${proposalId}`),
  setVote: (id: string, proposalId: string, yes: boolean) =>
    send(yes ? 'PUT' : 'DELETE', `${trip(id)}/proposals/${proposalId}/vote`),
  addActivity: (id: string, text: string) => send('POST', `${trip(id)}/activities`, { text }),
  closeVote: (id: string, proposalId: string) => send('POST', `${trip(id)}/vote/close`, { proposalId }),
  reopenVote: (id: string, voteEndsAt: string) => send('POST', `${trip(id)}/vote/reopen`, { voteEndsAt }),
  paymentLink: (linkId: string) => request<PaymentLinkView>(`/mock/payments/links/${linkId}`),
  payLink: (linkId: string, method: PaymentMethod, testCard?: TestCard) =>
    request<{ outcome: 'succeeded' | 'declined'; returnUrl: string }>(`/mock/payments/links/${linkId}/pay`, {
      method: 'POST',
      body: JSON.stringify({ method, ...(testCard && { testCard }) }),
    }),
  offers: (id: string) => request<OfferList>(`${trip(id)}/offers`),
  refreshOffers: (id: string) => send('POST', `${trip(id)}/offers/refresh`),
  chooseOffer: (id: string, offerId: string) => send('POST', `${trip(id)}/offers/${offerId}/choose`),
  raiseBudget: (id: string, budgetPerPersonCents: number) =>
    send('POST', `${trip(id)}/budget`, { budgetPerPersonCents }),
  setMeetingPoint: (
    id: string,
    input: { place: string; time: string; message: string; reminderMinutes: number | null },
  ) => send('PUT', `${trip(id)}/meeting-point`, input),
  confirmMeetingPoint: (id: string, revision: number) =>
    send('POST', `${trip(id)}/meeting-point/read`, { revision }),
  simulateDeparture: (id: string) => send('POST', `${trip(id)}/departure/simulate`),
  reportProblem: (id: string, problem: string) => send('POST', `${trip(id)}/problems`, { problem }),

  dashboard: (days: DashboardRange) =>
    request<{ dashboard: Dashboard }>(`/api/dashboard?days=${days}`).then((r) => r.dashboard),
  tripsInStep: (step: ProcessStepKey) =>
    request<{ trips: (TripRef & { since: string })[] }>(`/api/dashboard/steps/${step}`).then((r) => r.trips),
  tripProcess: (id: string) =>
    request<{ process: TripProcess }>(`${trip(id)}/process`).then((r) => r.process),
  processModel: async () => {
    const response = await fetch('/api/process-model', { credentials: 'same-origin' });
    if (!response.ok) throw new ApiError(response.status, response.statusText);
    return response.text();
  },

  cases: (filter: { query: string; status: 'open' | 'all' }) =>
    request<{ cases: CaseRow[] }>(`/api/cases?${new URLSearchParams(filter).toString()}`).then(
      (r) => r.cases,
    ),
  supportCase: (caseId: string) =>
    request<{ case: CaseDetail }>(`/api/cases/${encodeURIComponent(caseId)}`).then((r) => r.case),
  addNote: (caseId: string, text: string) => send('POST', `/api/cases/${caseId}/notes`, { text }),
  resolveCase: (caseId: string) => send('POST', `/api/cases/${caseId}/resolve`),
  resendLink: (caseId: string, paymentId: string, withoutCard: boolean) =>
    send('POST', `/api/cases/${caseId}/payments/${paymentId}/resend`, { withoutCard }),
  acceptSuggestion: (caseId: string, suggestionId: string) =>
    send('POST', `/api/cases/${caseId}/suggestions/${suggestionId}/accept`),
  requestApproval: (caseId: string, reason: string) =>
    send('POST', `/api/cases/${caseId}/approvals`, { reason }),
  approvals: (status: 'open' | 'all') =>
    request<{ approvals: ApprovalView[] }>(`/api/approvals?status=${status}`).then((r) => r.approvals),
  decideApproval: (approvalId: string, decision: 'GRANTED' | 'REJECTED') =>
    send('POST', `/api/approvals/${approvalId}/decision`, { decision }),
};
