import { describe, expect, it } from 'vitest';
import { createTripSchema, type CreateTripInput } from './trip-form.ts';

const now = new Date('2027-01-10T12:00:00Z');
const valid: CreateTripInput = {
  title: 'Weekend Hamburg',
  destination: 'Hamburg',
  proposals: [{ startDate: '2027-02-05', endDate: '2027-02-07' }],
  voteEndsAt: '2027-01-20T18:00:00+01:00',
  budgetPerPersonCents: 12_000,
  participants: [{ name: 'Sofía Martínez', email: 'Sofia@Example.org', language: 'en' }],
};

function issues(input: unknown, organizerEmail?: string) {
  const result = createTripSchema(now, organizerEmail).safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
}

describe('Startformular „Reise anlegen“', () => {
  it('akzeptiert gültige Eingaben und normalisiert E-Mails', () => {
    const parsed = createTripSchema(now).parse(valid);
    expect(parsed.participants[0]?.email).toBe('sofia@example.org');
  });

  it('meldet Fehler am Feld als Übersetzungsschlüssel', () => {
    expect(
      issues({ ...valid, title: 'Hi', budgetPerPersonCents: 0, participants: [], proposals: [] }),
    ).toEqual(
      expect.arrayContaining([
        'title:titleLength',
        'budgetPerPersonCents:budgetRange',
        'participants:participantsRequired',
        'proposals:proposalsRequired',
      ]),
    );
  });

  it('Abstimmungsende muss in der Zukunft und vor dem frühesten Termin liegen', () => {
    expect(issues({ ...valid, voteEndsAt: '2027-01-01T10:00:00Z' })).toContain('voteEndsAt:voteEndPast');
    expect(issues({ ...valid, voteEndsAt: '2027-02-06T10:00:00Z' })).toContain(
      'proposals.0.startDate:beforeVoteEnd',
    );
  });

  it('verlangt eindeutige E-Mails – auch gegenüber der Organisatorin', () => {
    const twice = { ...valid, participants: [...valid.participants, { ...valid.participants[0]! }] };
    expect(issues(twice)).toContain('participants.1.email:emailDuplicate');
    expect(issues(valid, 'sofia@example.org')).toContain('participants.0.email:emailDuplicate');
  });

  it('Budget höchstens 5.000 € pro Person', () => {
    expect(issues({ ...valid, budgetPerPersonCents: 500_001 })).toContain('budgetPerPersonCents:budgetRange');
  });
});
