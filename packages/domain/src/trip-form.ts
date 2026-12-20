import { z } from 'zod';
import { LANGUAGES } from './roles.ts';
import { dateRangeIssue } from './voting.ts';

export const BUDGET_MAX_CENTS = 500_000;

/**
 * Fehlermeldungen sind Übersetzungsschlüssel (`errors.<code>`), damit API und Oberfläche dieselben Texte in DE/EN
 * zeigen. Regeln laut docs/02-domaenenmodell.md, Abschnitt „Startformular“.
 */
const participantSchema = z.object({
  name: z.string().trim().min(2, 'nameLength').max(80, 'nameLength'),
  email: z.string().trim().toLowerCase().pipe(z.email('emailInvalid')),
  language: z.enum(LANGUAGES, 'languageInvalid'),
});

const proposalSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
});

const baseSchema = z.object({
  title: z.string().trim().min(3, 'titleLength').max(80, 'titleLength'),
  destination: z.string().trim().min(2, 'destinationLength').max(80, 'destinationLength'),
  proposals: z.array(proposalSchema).min(1, 'proposalsRequired').max(10, 'proposalsTooMany'),
  voteEndsAt: z.iso.datetime({ offset: true, message: 'voteEndInvalid' }),
  budgetPerPersonCents: z
    .number('budgetInvalid')
    .int('budgetInvalid')
    .positive('budgetRange')
    .max(BUDGET_MAX_CENTS, 'budgetRange'),
  participants: z.array(participantSchema).min(1, 'participantsRequired').max(19, 'participantsTooMany'),
});

export type CreateTripInput = z.infer<typeof baseSchema>;

/** Schema mit den zeitabhängigen Regeln; `now` wird übergeben, damit Tests deterministisch sind. */
export function createTripSchema(now: Date, organizerEmail?: string) {
  return baseSchema.superRefine((input, ctx) => {
    const voteEndsAt = new Date(input.voteEndsAt);
    if (voteEndsAt.getTime() <= now.getTime()) {
      ctx.addIssue({ code: 'custom', path: ['voteEndsAt'], message: 'voteEndPast' });
    }

    input.proposals.forEach((proposal, index) => {
      const issue = dateRangeIssue(proposal, voteEndsAt, now);
      if (issue) ctx.addIssue({ code: 'custom', path: ['proposals', index, 'startDate'], message: issue });
    });

    const seen = new Set<string>(organizerEmail ? [organizerEmail.toLowerCase()] : []);
    input.participants.forEach((participant, index) => {
      if (seen.has(participant.email)) {
        ctx.addIssue({ code: 'custom', path: ['participants', index, 'email'], message: 'emailDuplicate' });
      }
      seen.add(participant.email);
    });
  });
}

export const addProposalSchema = proposalSchema;
export const addActivitySchema = z.object({
  text: z.string().trim().min(2, 'activityLength').max(120, 'activityLength'),
});
export const addParticipantSchema = participantSchema;
export const closeVoteSchema = z.object({ proposalId: z.uuid('proposalInvalid') });
export const reopenVoteSchema = z.object({
  voteEndsAt: z.iso.datetime({ offset: true, message: 'voteEndInvalid' }),
});
export const raiseBudgetSchema = z.object({
  budgetPerPersonCents: z.number('budgetInvalid').int('budgetInvalid').positive('budgetRange'),
});
