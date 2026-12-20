import type {
  BookingStatus,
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

export interface InputIssue {
  path: string;
  /** Übersetzungsschlüssel unter `errors.` */
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly issues: InputIssue[];
  /** fachlicher Fehlercode, z. B. offerExpired (Übersetzung unter errors.) */
  readonly code: string | undefined;

  constructor(status: number, message: string, issues: InputIssue[] = [], code?: string) {
    super(message);
    this.status = status;
    this.issues = issues;
    this.code = code;
  }
}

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

const send = (method: string, path: string, payload?: unknown) =>
  request<unknown>(path, { method, body: JSON.stringify(payload ?? {}) });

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
  | 'payment.pay';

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
  can: Record<TripCommand, boolean>;
  history: { at: string; actorName: string; action: string; details: Record<string, unknown> | null }[];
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
  ticket: string | null;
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
}

export type TestCard = 'success' | 'decline';

export interface OfferList {
  offers: Offer[];
  suggestedBudgetCents: number | null;
}

const trip = (id: string) => `/api/trips/${encodeURIComponent(id)}`;

export const api = {
  personas: () => request<{ personas: Persona[] }>('/api/auth/personas').then((r) => r.personas),
  me: () => request<{ user: CurrentUser }>('/api/auth/me').then((r) => r.user),
  login: (login: string) => send('POST', '/api/auth/login', { login }),
  logout: () => send('POST', '/api/auth/logout'),

  trips: () => request<{ trips: TripSummary[] }>('/api/trips').then((r) => r.trips),
  trip: (id: string) => request<{ trip: TripDetail }>(trip(id)).then((r) => r.trip),
  createTrip: (input: CreateTripInput) =>
    request<{ id: string }>('/api/trips', { method: 'POST', body: JSON.stringify(input) }),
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
};
