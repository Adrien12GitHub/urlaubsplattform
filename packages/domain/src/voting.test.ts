import { describe, expect, it } from 'vitest';
import { dateRangeIssue, leadingProposal, tallyProposals } from './voting.ts';

const now = new Date('2027-01-10T12:00:00Z');
const voteEndsAt = new Date('2027-01-20T18:00:00Z');

describe('Terminvorschlag', () => {
  it('akzeptiert einen gültigen Zeitraum nach dem Abstimmungsende', () => {
    expect(dateRangeIssue({ startDate: '2027-02-05', endDate: '2027-02-07' }, voteEndsAt, now)).toBeNull();
  });

  it.each([
    [{ startDate: '2027-02-31', endDate: '2027-03-02' }, 'dateInvalid'],
    [{ startDate: '2027-02-07', endDate: '2027-02-05' }, 'dateOrder'],
    [{ startDate: '2027-02-05', endDate: '2027-02-05' }, 'dateOrder'],
    [{ startDate: '2027-01-10', endDate: '2027-01-12' }, 'datePast'],
    [{ startDate: '2027-02-01', endDate: '2027-02-16' }, 'tooManyNights'],
    [{ startDate: '2027-01-20', endDate: '2027-01-22' }, 'beforeVoteEnd'],
  ] as const)('%o → %s', (range, issue) => {
    expect(dateRangeIssue(range, voteEndsAt, now)).toBe(issue);
  });

  it('erlaubt genau 14 Nächte', () => {
    expect(dateRangeIssue({ startDate: '2027-02-01', endDate: '2027-02-15' }, voteEndsAt, now)).toBeNull();
  });
});

describe('Auszählung', () => {
  const proposals = [
    { id: 'b', startDate: '2027-02-12', endDate: '2027-02-14', voterIds: ['lena', 'jonas'] },
    { id: 'a', startDate: '2027-02-05', endDate: '2027-02-07', voterIds: ['mia', 'paul'] },
    { id: 'c', startDate: '2027-02-19', endDate: '2027-02-21', voterIds: ['sofia'] },
  ];

  it('zählt Zusagen, markiert die eigene Stimme und sortiert nach Datum', () => {
    const tally = tallyProposals(proposals, 'lena');
    expect(tally.map((p) => [p.id, p.yesVotes, p.votedByMe, p.nights])).toEqual([
      ['a', 2, false, 2],
      ['b', 2, true, 2],
      ['c', 1, false, 2],
    ]);
  });

  it('schlägt bei Gleichstand den frühesten Termin vor', () => {
    expect(leadingProposal(tallyProposals(proposals, 'lena'))?.id).toBe('a');
    expect(leadingProposal([])).toBeNull();
  });
});
