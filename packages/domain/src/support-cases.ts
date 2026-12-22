import { z } from 'zod';
import type { GlobalRole } from './roles.ts';
import { defineStateMachine } from './state-machine.ts';

/** Fallstatus (02-domaenenmodell.md, A15): Offen · Wird wiederholt · Wartet auf Partner · Erledigt */
export const CASE_STATUSES = ['OPEN', 'RETRYING', 'WAITING_FOR_PARTNER', 'RESOLVED'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

export const caseStatusMachine = defineStateMachine<CaseStatus>('Fall', {
  OPEN: ['RETRYING', 'WAITING_FOR_PARTNER', 'RESOLVED'],
  RETRYING: ['OPEN', 'WAITING_FOR_PARTNER', 'RESOLVED'],
  WAITING_FOR_PARTNER: ['RESOLVED'],
  RESOLVED: [],
});

/** Woher ein Fall kommt: Kund:in meldet, Zahlungsfrist abgelaufen, Partner lehnt ab, Auftrag endgültig gescheitert,
 * Agent übergibt */
export const CASE_SOURCES = [
  'CUSTOMER_REPORT',
  'PAYMENT_DEADLINE',
  'BOOKING_FAILED',
  'PARTNER_UNREACHABLE',
  'AGENT_HANDOVER',
] as const;
export type CaseSource = (typeof CASE_SOURCES)[number];

export const isCaseOpen = (status: CaseStatus) => status !== 'RESOLVED';

/** Freigabe „Buchung trotz offener Zahlung freigeben“: Beantragt → Erteilt | Abgelehnt */
export const APPROVAL_STATUSES = ['REQUESTED', 'GRANTED', 'REJECTED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const approvalStatusMachine = defineStateMachine<ApprovalStatus>('Freigabe', {
  REQUESTED: ['GRANTED', 'REJECTED'],
  GRANTED: [],
  REJECTED: [],
});

export const MAX_PROBLEM_LENGTH = 1000;
export const MAX_NOTE_LENGTH = 2000;
export const MIN_REASON_LENGTH = 10;

/**
 * Vier-Augen-Prinzip (rechte-matrix.md): Entscheiden darf nur die Leitung – und nie die Person, die beantragt hat.
 * Liefert den Grund, warum nicht, oder null.
 */
export function approvalDecisionBlocker(input: {
  deciderRole: GlobalRole | null;
  deciderAccountId: string;
  requestedByAccountId: string;
  status: ApprovalStatus;
}): 'notLead' | 'ownRequest' | 'alreadyDecided' | null {
  if (input.deciderRole !== 'BOOKING_LEAD') return 'notLead';
  if (input.status !== 'REQUESTED') return 'alreadyDecided';
  if (input.deciderAccountId === input.requestedByAccountId) return 'ownRequest';
  return null;
}

/** „Problem melden“ (Kund:in), interne Notiz, Freigabe beantragen und entscheiden – Fehlertexte als Schlüssel */
export const reportProblemSchema = z.object({
  problem: z
    .string('problemRequired')
    .trim()
    .min(1, 'problemRequired')
    .max(MAX_PROBLEM_LENGTH, 'problemTooLong'),
});

export const caseNoteSchema = z.object({
  text: z.string('noteRequired').trim().min(1, 'noteRequired').max(MAX_NOTE_LENGTH, 'noteTooLong'),
});

export const resendLinkSchema = z.object({ withoutCard: z.boolean().default(false) });

export const approvalRequestSchema = z.object({
  reason: z
    .string('reasonTooShort')
    .trim()
    .min(MIN_REASON_LENGTH, 'reasonTooShort')
    .max(MAX_NOTE_LENGTH, 'noteTooLong'),
});

export const approvalDecisionSchema = z.object({ decision: z.enum(['GRANTED', 'REJECTED']) });
