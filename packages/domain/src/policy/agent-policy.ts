import type { SuggestionStatus } from '../agent.ts';
import type { PaymentStatus } from '../payments.ts';
import { isCaseOpen, type CaseSource, type CaseStatus } from '../support-cases.ts';
import type { CaseActor } from './case-policy.ts';
import type { Decision, Denial } from './trip-policy.ts';

/**
 * Policy für Aktionen rund um den Buchungs-Agenten, mit den Fakten, die jede Aktion braucht (rechte-matrix.md:
 * Agent Fall CRU, Zahlung RU, Buchung CRU). Freigaben beantragt und entscheidet er nie – siehe case-policy.ts.
 */
export type AgentRequest =
  | { action: 'payment.remind'; paymentStatus: PaymentStatus }
  | { action: 'case.handOver'; inPaymentPhase: boolean; hasOpenCase: boolean }
  | { action: 'case.suggest'; caseStatus: CaseStatus; paymentStatus: PaymentStatus }
  | { action: 'case.retryJob'; caseStatus: CaseStatus; caseSource: CaseSource; jobFailed: boolean }
  | {
      action: 'suggestion.accept';
      caseStatus: CaseStatus;
      suggestionStatus: SuggestionStatus;
      /** Die Zahlung ist noch abgelehnt und ihr Link derselbe wie beim Vorschlag */
      stillApplies: boolean;
    };

const ALLOW: Decision = { allowed: true };
const deny = (reason: Denial, code?: string): Decision => ({ allowed: false, reason, ...(code && { code }) });
const when = (ok: boolean, code?: string): Decision => (ok ? ALLOW : deny('INVALID_STATE', code));

export function decideAgentRequest(actor: CaseActor, request: AgentRequest): Decision {
  // Übernehmen ist die Bestätigung durch einen Menschen – der Agent bestätigt sich nie selbst.
  if (request.action === 'suggestion.accept') {
    if (actor.globalRole !== 'BOOKING_STAFF') return deny('FORBIDDEN');
    if (!isCaseOpen(request.caseStatus)) return deny('INVALID_STATE', 'caseResolved');
    return when(request.suggestionStatus === 'PROPOSED' && request.stillApplies, 'suggestionOutdated');
  }

  if (actor.globalRole !== 'PLATFORM_AGENT') return deny('FORBIDDEN');
  switch (request.action) {
    case 'payment.remind':
      return when(request.paymentStatus === 'OPEN');
    case 'case.handOver':
      return when(request.inPaymentPhase && !request.hasOpenCase);
    case 'case.suggest':
      return when(isCaseOpen(request.caseStatus) && request.paymentStatus === 'DECLINED');
    case 'case.retryJob':
      return when(
        request.caseStatus === 'OPEN' && request.caseSource === 'PARTNER_UNREACHABLE' && request.jobFailed,
      );
  }
}
