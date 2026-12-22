import { describe, expect, it } from 'vitest';
import type { GlobalRole } from '../roles.ts';
import { decideAgentRequest, type AgentRequest } from './agent-policy.ts';
import { decideCase } from './case-policy.ts';

const actor = (globalRole: GlobalRole | null) => ({ accountId: 'acc', globalRole });
const result = (role: GlobalRole | null, request: AgentRequest) => {
  const decision = decideAgentRequest(actor(role), request);
  return decision.allowed ? 'ALLOW' : decision.reason;
};

const REMIND: AgentRequest = { action: 'payment.remind', paymentStatus: 'OPEN' };
const HAND_OVER: AgentRequest = { action: 'case.handOver', inPaymentPhase: true, hasOpenCase: false };
const SUGGEST: AgentRequest = { action: 'case.suggest', caseStatus: 'OPEN', paymentStatus: 'DECLINED' };
const RETRY: AgentRequest = {
  action: 'case.retryJob',
  caseStatus: 'OPEN',
  caseSource: 'PARTNER_UNREACHABLE',
  jobFailed: true,
};
const ACCEPT: AgentRequest = {
  action: 'suggestion.accept',
  caseStatus: 'OPEN',
  suggestionStatus: 'PROPOSED',
  stillApplies: true,
};

describe('Policy: Buchungs-Agent', () => {
  it.each([REMIND, HAND_OVER, SUGGEST, RETRY])('$action: nur der Agent', (request) => {
    expect(result('PLATFORM_AGENT', request)).toBe('ALLOW');
    for (const role of ['BOOKING_STAFF', 'BOOKING_LEAD', null] as const) {
      expect(result(role, request)).toBe('FORBIDDEN');
    }
  });

  it('Vorschlag übernehmen: nur das Buchungsmanagement – nie der Agent selbst', () => {
    expect(result('BOOKING_STAFF', ACCEPT)).toBe('ALLOW');
    for (const role of ['PLATFORM_AGENT', 'BOOKING_LEAD', null] as const) {
      expect(result(role, ACCEPT)).toBe('FORBIDDEN');
    }
  });

  it.each<[string, GlobalRole, AgentRequest]>([
    ['Erinnerung an bezahlte Zahlung', 'PLATFORM_AGENT', { ...REMIND, paymentStatus: 'PAID' }],
    ['Übergabe trotz offenem Fall', 'PLATFORM_AGENT', { ...HAND_OVER, hasOpenCase: true }],
    ['Übergabe außerhalb der Zahlung', 'PLATFORM_AGENT', { ...HAND_OVER, inPaymentPhase: false }],
    ['Vorschlag ohne Ablehnung', 'PLATFORM_AGENT', { ...SUGGEST, paymentStatus: 'OPEN' }],
    ['Vorschlag im erledigten Fall', 'PLATFORM_AGENT', { ...SUGGEST, caseStatus: 'RESOLVED' }],
    ['zweite Wiederholung', 'PLATFORM_AGENT', { ...RETRY, caseStatus: 'RETRYING' }],
    ['Wiederholung nach Absage', 'PLATFORM_AGENT', { ...RETRY, caseSource: 'BOOKING_FAILED' }],
    ['veralteter Vorschlag', 'BOOKING_STAFF', { ...ACCEPT, stillApplies: false }],
    ['schon übernommen', 'BOOKING_STAFF', { ...ACCEPT, suggestionStatus: 'ACCEPTED' }],
    ['Fall erledigt', 'BOOKING_STAFF', { ...ACCEPT, caseStatus: 'RESOLVED' }],
  ])('%s → INVALID_STATE', (_name, role, request) => {
    expect(result(role, request)).toBe('INVALID_STATE');
  });

  it('Freigaben bleiben Menschen vorbehalten', () => {
    const facts = {
      status: 'OPEN' as const,
      awaitingResolution: true,
      pendingApproval: false,
      approval: { requestedByAccountId: 'mara', status: 'REQUESTED' as const },
    };
    expect(decideCase('approval.request', actor('PLATFORM_AGENT'), facts).allowed).toBe(false);
    expect(decideCase('approval.decide', actor('PLATFORM_AGENT'), facts).allowed).toBe(false);
  });
});
