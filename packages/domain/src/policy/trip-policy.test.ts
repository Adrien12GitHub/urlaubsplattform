import { describe, expect, it } from 'vitest';
import { actorFor, MATRIX_CASES, NOW, tripFor } from './matrix.cases.ts';
import { decideTrip, decideTripCreate } from './trip-policy.ts';

describe('Rechte-Matrix · Reise, Teilnahme, Terminvorschlag', () => {
  it.each(MATRIX_CASES)('$role · $action · $situation → $expected', (matrixCase) => {
    const decision = decideTrip(
      matrixCase.action,
      actorFor(matrixCase.role),
      tripFor(matrixCase.role, matrixCase.situation),
      {
        now: NOW,
        ownsProposal: matrixCase.ownsProposal ?? false,
      },
    );
    expect(decision.allowed ? 'ALLOW' : decision.reason).toBe(matrixCase.expected);
  });

  it('Reise anlegen dürfen nur Kund:innen', () => {
    expect(decideTripCreate(actorFor('OUTSIDER')).allowed).toBe(true);
    for (const role of ['BOOKING_STAFF', 'BOOKING_LEAD', 'PLATFORM_AGENT'] as const) {
      expect(decideTripCreate(actorFor(role))).toEqual({ allowed: false, reason: 'FORBIDDEN' });
    }
  });
});
