import { isIsoDate, nightsBetween, todayIso, type IsoDate } from './dates.ts';

export const MAX_TRIP_NIGHTS = 14;

export interface DateRange {
  startDate: IsoDate;
  endDate: IsoDate;
}

/** Fehlercodes; die Oberfläche übersetzt sie (Schlüssel `errors.<code>`). */
export type DateRangeIssue = 'dateInvalid' | 'dateOrder' | 'datePast' | 'tooManyNights' | 'beforeVoteEnd';

/**
 * Regeln für einen Terminvorschlag (Startformular und später hinzugefügte Vorschläge):
 * Von < Bis, Von in der Zukunft, höchstens 14 Nächte, Beginn erst nach dem Ende der Abstimmung.
 */
export function dateRangeIssue(range: DateRange, voteEndsAt: Date, now: Date): DateRangeIssue | null {
  if (!isIsoDate(range.startDate) || !isIsoDate(range.endDate)) return 'dateInvalid';
  if (range.startDate >= range.endDate) return 'dateOrder';
  if (range.startDate <= todayIso(now)) return 'datePast';
  if (nightsBetween(range.startDate, range.endDate) > MAX_TRIP_NIGHTS) return 'tooManyNights';
  if (range.startDate <= todayIso(voteEndsAt)) return 'beforeVoteEnd';
  return null;
}

export function isVoteRunning(voteEndsAt: Date, now: Date): boolean {
  return now.getTime() < voteEndsAt.getTime();
}

export interface ProposalTally extends DateRange {
  id: string;
  nights: number;
  /** abgeleitetes Attribut /Zusagen */
  yesVotes: number;
  votedByMe: boolean;
}

export function tallyProposals(
  proposals: readonly (DateRange & { id: string; voterIds: readonly string[] })[],
  myTravelerId: string,
): ProposalTally[] {
  return proposals
    .map(({ voterIds, ...proposal }) => ({
      ...proposal,
      nights: nightsBetween(proposal.startDate, proposal.endDate),
      yesVotes: voterIds.length,
      votedByMe: voterIds.includes(myTravelerId),
    }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** Vorschlag mit den meisten Zusagen; bei Gleichstand der früheste (A8: wird vorgeschlagen, nicht automatisch gewählt). */
export function leadingProposal<T extends DateRange & { yesVotes: number }>(tally: readonly T[]): T | null {
  let best: T | null = null;
  for (const proposal of tally) {
    if (
      !best ||
      proposal.yesVotes > best.yesVotes ||
      (proposal.yesVotes === best.yesVotes && proposal.startDate < best.startDate)
    ) {
      best = proposal;
    }
  }
  return best;
}
