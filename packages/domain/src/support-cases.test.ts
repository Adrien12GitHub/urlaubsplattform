import { describe, expect, it } from 'vitest';
import { approvalDecisionBlocker, approvalStatusMachine, caseStatusMachine } from './support-cases.ts';

describe('Fallstatus (A15)', () => {
  it('erlaubt Offen → Wird wiederholt → Offen und alle offenen Zustände → Erledigt', () => {
    expect(caseStatusMachine.transition('OPEN', 'RETRYING')).toBe('RETRYING');
    expect(caseStatusMachine.transition('RETRYING', 'OPEN')).toBe('OPEN');
    expect(caseStatusMachine.transition('WAITING_FOR_PARTNER', 'RESOLVED')).toBe('RESOLVED');
  });

  it('ein erledigter Fall bleibt erledigt; Wartet auf Partner geht nicht zurück zu Offen', () => {
    expect(caseStatusMachine.allowedTargets('RESOLVED')).toEqual([]);
    expect(caseStatusMachine.canTransition('WAITING_FOR_PARTNER', 'OPEN')).toBe(false);
  });
});

describe('Freigabe – Vier-Augen-Prinzip', () => {
  const request = { deciderAccountId: 'katrin', requestedByAccountId: 'mara', status: 'REQUESTED' as const };

  it('die Leitung entscheidet über fremde Anträge', () => {
    expect(approvalDecisionBlocker({ ...request, deciderRole: 'BOOKING_LEAD' })).toBeNull();
  });

  it('nie über den eigenen Antrag', () => {
    expect(
      approvalDecisionBlocker({ ...request, deciderRole: 'BOOKING_LEAD', requestedByAccountId: 'katrin' }),
    ).toBe('ownRequest');
  });

  it('nur die Leitung, und nur einmal', () => {
    expect(approvalDecisionBlocker({ ...request, deciderRole: 'BOOKING_STAFF' })).toBe('notLead');
    expect(approvalDecisionBlocker({ ...request, deciderRole: null })).toBe('notLead');
    expect(approvalDecisionBlocker({ ...request, deciderRole: 'BOOKING_LEAD', status: 'GRANTED' })).toBe(
      'alreadyDecided',
    );
    expect(approvalStatusMachine.canTransition('REJECTED', 'GRANTED')).toBe(false);
  });
});
