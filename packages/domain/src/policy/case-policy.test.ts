import { describe, expect, it } from 'vitest';
import type { GlobalRole } from '../roles.ts';
import { decideCase, type CaseAction, type CaseFacts } from './case-policy.ts';

const OPEN_CASE: CaseFacts = {
  status: 'OPEN',
  awaitingResolution: true,
  paymentResendable: true,
  pendingApproval: false,
};
const RESOLVED: CaseFacts = { ...OPEN_CASE, status: 'RESOLVED' };
type Role = GlobalRole | 'CUSTOMER';

const actor = (role: Role, accountId = `acc-${role}`) => ({
  accountId,
  globalRole: role === 'CUSTOMER' ? null : role,
});

/** Spalte „Fall“ (und Zahlung neu senden, Freigabe) der Rechte-Matrix: Rolle × Aktion → Ergebnis */
const CASES: [Role, CaseAction, CaseFacts, string][] = [
  ['CUSTOMER', 'cases.list', OPEN_CASE, 'FORBIDDEN'],
  ['CUSTOMER', 'case.read', OPEN_CASE, 'FORBIDDEN'],
  ['CUSTOMER', 'case.note', OPEN_CASE, 'FORBIDDEN'],
  ['BOOKING_STAFF', 'cases.list', OPEN_CASE, 'ALLOW'],
  ['BOOKING_LEAD', 'case.read', OPEN_CASE, 'ALLOW'],
  ['PLATFORM_AGENT', 'case.read', OPEN_CASE, 'ALLOW'],
  ['BOOKING_STAFF', 'case.note', OPEN_CASE, 'ALLOW'],
  ['BOOKING_STAFF', 'case.note', RESOLVED, 'INVALID_STATE'],
  ['BOOKING_LEAD', 'case.note', OPEN_CASE, 'FORBIDDEN'],
  ['BOOKING_STAFF', 'case.resolve', OPEN_CASE, 'ALLOW'],
  ['BOOKING_LEAD', 'case.resolve', OPEN_CASE, 'FORBIDDEN'],
  ['BOOKING_STAFF', 'payment.resendLink', OPEN_CASE, 'ALLOW'],
  ['PLATFORM_AGENT', 'payment.resendLink', OPEN_CASE, 'ALLOW'],
  ['BOOKING_LEAD', 'payment.resendLink', OPEN_CASE, 'FORBIDDEN'],
  ['BOOKING_STAFF', 'payment.resendLink', { ...OPEN_CASE, paymentResendable: false }, 'INVALID_STATE'],
  ['BOOKING_STAFF', 'payment.resendLink', RESOLVED, 'INVALID_STATE'],
  ['BOOKING_STAFF', 'approval.request', OPEN_CASE, 'ALLOW'],
  ['BOOKING_LEAD', 'approval.request', OPEN_CASE, 'ALLOW'],
  ['PLATFORM_AGENT', 'approval.request', OPEN_CASE, 'FORBIDDEN'],
  ['BOOKING_STAFF', 'approval.request', { ...OPEN_CASE, pendingApproval: true }, 'INVALID_STATE'],
  ['BOOKING_STAFF', 'approval.request', { ...OPEN_CASE, awaitingResolution: false }, 'INVALID_STATE'],
];

describe('Rechte-Matrix: Fall', () => {
  it.each(CASES)('%s · %s → %s', (role, action, facts, expected) => {
    const decision = decideCase(action, actor(role), facts);
    expect(decision.allowed ? 'ALLOW' : decision.reason).toBe(expected);
  });
});

describe('Freigabe entscheiden (Vier-Augen)', () => {
  const pending = (requestedBy: string): CaseFacts => ({
    ...OPEN_CASE,
    pendingApproval: true,
    approval: { requestedByAccountId: requestedBy, status: 'REQUESTED' },
  });

  it('Leitung entscheidet über Antrag des Buchungsmanagements', () => {
    expect(decideCase('approval.decide', actor('BOOKING_LEAD', 'katrin'), pending('mara')).allowed).toBe(
      true,
    );
  });

  it('nie dieselbe Person – mit Grund für die Oberfläche', () => {
    expect(decideCase('approval.decide', actor('BOOKING_LEAD', 'katrin'), pending('katrin'))).toEqual({
      allowed: false,
      reason: 'FORBIDDEN',
      code: 'ownRequest',
    });
  });

  it('Buchungsmanagement und Agent entscheiden nicht', () => {
    expect(decideCase('approval.decide', actor('BOOKING_STAFF', 'tobias'), pending('mara')).allowed).toBe(
      false,
    );
    expect(decideCase('approval.decide', actor('PLATFORM_AGENT'), pending('mara')).allowed).toBe(false);
  });
});
