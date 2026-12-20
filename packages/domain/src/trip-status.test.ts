import { describe, expect, it } from 'vitest';
import { InvalidTransitionError, tripStatusMachine } from './index.ts';

describe('Reisestatus', () => {
  it('folgt den Meilensteinen des Prozesses', () => {
    let status = tripStatusMachine.transition('PLANNING', 'PLAN_FIXED');
    status = tripStatusMachine.transition(status, 'BOOKED');
    status = tripStatusMachine.transition(status, 'ALL_ABOARD');
    expect(status).toBe('ALL_ABOARD');
  });

  it.each([
    ['PLANNING', 'BOOKED'],
    ['PLAN_FIXED', 'PLANNING'],
    ['BOOKED', 'PLAN_FIXED'],
    ['ALL_ABOARD', 'PLANNING'],
  ] as const)('verbietet den Sprung %s → %s', (from, to) => {
    expect(tripStatusMachine.canTransition(from, to)).toBe(false);
    expect(() => tripStatusMachine.transition(from, to)).toThrow(InvalidTransitionError);
  });

  it('kennt nach „Alle sitzen im Zug“ keine Übergänge mehr', () => {
    expect(tripStatusMachine.allowedTargets('ALL_ABOARD')).toEqual([]);
  });
});
