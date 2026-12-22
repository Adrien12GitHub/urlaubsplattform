import { describe, expect, it } from 'vitest';
import type { GlobalRole } from '../roles.ts';
import { decideProcess, type ProcessAction } from './process-policy.ts';

const CASES: [ProcessAction, GlobalRole | null, boolean][] = [
  ['dashboard.read', 'BOOKING_LEAD', true],
  ['dashboard.read', 'BOOKING_STAFF', false],
  ['dashboard.read', 'PLATFORM_AGENT', false],
  ['dashboard.read', null, false],
  ['process.read', 'BOOKING_LEAD', true],
  ['process.read', 'BOOKING_STAFF', true],
  ['process.read', 'PLATFORM_AGENT', true],
  ['process.read', null, false],
];

describe('Rechte: Dashboard und Einzelfall', () => {
  it.each(CASES)('%s als %s → %s', (action, globalRole, allowed) => {
    expect(decideProcess(action, { globalRole }).allowed).toBe(allowed);
  });
});
