import type { GlobalRole } from '../roles.ts';
import {
  approvalDecisionBlocker,
  isCaseOpen,
  type ApprovalStatus,
  type CaseStatus,
} from '../support-cases.ts';
import type { Decision, Denial } from './trip-policy.ts';

/**
 * Policy für Fall, interne Notiz, Zahlungslink neu senden und Freigabe (rechte-matrix.md, Spalten Fall und Zahlung,
 * Vier-Augen-Prinzip). Kund:innen haben auf Fälle keinen Zugriff – sie lösen nur „Problem melden“ aus (trip-policy).
 */
export type CaseAction =
  | 'cases.list'
  | 'case.read'
  | 'case.note'
  | 'case.resolve'
  | 'payment.resendLink'
  | 'approval.request'
  | 'approval.decide';

export interface CaseActor {
  accountId: string;
  globalRole: GlobalRole | null;
}

export interface CaseFacts {
  status: CaseStatus;
  /** Aufgabe 10 „Fehlgeschlagene Buchung klären“ ist aktiv */
  awaitingResolution: boolean;
  /** Für resendLink: Zielzahlung ist offen oder abgelehnt (nicht bezahlt) */
  paymentResendable?: boolean;
  /** Es gibt bereits einen offenen Freigabeantrag */
  pendingApproval: boolean;
  /** Für approval.decide: der zu entscheidende Antrag */
  approval?: { requestedByAccountId: string; status: ApprovalStatus };
}

const ALLOW: Decision = { allowed: true };
const deny = (reason: Denial, code?: string): Decision => ({ allowed: false, reason, ...(code && { code }) });

export function decideCase(action: CaseAction, actor: CaseActor, facts: CaseFacts | null): Decision {
  const role = actor.globalRole;
  if (!role) return deny('FORBIDDEN');
  const staff = role === 'BOOKING_STAFF';
  const lead = role === 'BOOKING_LEAD';
  const agent = role === 'PLATFORM_AGENT';

  // Fall: CRU Buchungsmanagement und Agent, R Leitung
  if (action === 'cases.list' || action === 'case.read') return ALLOW;
  if (!facts) return deny('NOT_FOUND');
  const open = isCaseOpen(facts.status);
  const when = (ok: boolean, code?: string): Decision => (ok ? ALLOW : deny('INVALID_STATE', code));

  switch (action) {
    case 'case.note':
    case 'case.resolve':
      return staff || agent ? when(open, 'caseResolved') : deny('FORBIDDEN');
    case 'payment.resendLink':
      // Zahlung: RU nur Agent; Buchungsmanagement „Zahlungsprobleme klären“ (Maske 4) – Leitung nur R
      if (!staff && !agent) return deny('FORBIDDEN');
      if (!open) return deny('INVALID_STATE', 'caseResolved');
      return when(facts.paymentResendable === true, 'paymentNotResendable');
    case 'approval.request':
      // Buchungsmanagement beantragt; die Leitung darf beantragen, aber dann nicht selbst entscheiden (Maske 5)
      if (!staff && !lead) return deny('FORBIDDEN');
      if (!open || !facts.awaitingResolution) return deny('INVALID_STATE', 'approvalNotPossible');
      return when(!facts.pendingApproval, 'approvalPending');
    case 'approval.decide': {
      if (!facts.approval) return deny('NOT_FOUND');
      const blocker = approvalDecisionBlocker({
        deciderRole: role,
        deciderAccountId: actor.accountId,
        requestedByAccountId: facts.approval.requestedByAccountId,
        status: facts.approval.status,
      });
      if (blocker === 'notLead') return deny('FORBIDDEN');
      if (blocker === 'ownRequest') return deny('FORBIDDEN', 'ownRequest');
      if (blocker === 'alreadyDecided') return deny('INVALID_STATE', 'approvalDecided');
      return ALLOW;
    }
  }
}
