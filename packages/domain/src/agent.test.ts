import { describe, expect, it } from 'vitest';
import { planAgentCommands, suggestionStatusMachine, type AgentTripFacts } from './agent.ts';

const NOW = new Date('2027-01-10T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const facts = (overrides: Partial<AgentTripFacts> = {}): AgentTripFacts => ({
  tripId: 'trip',
  tripStatus: 'PLAN_FIXED',
  inPaymentPhase: true,
  payments: [],
  reservedUntil: hoursAgo(-30),
  cases: [],
  ...overrides,
});
const payment = (status: 'OPEN' | 'PAID' | 'DECLINED', sentHoursAgo: number | null) => ({
  id: 'pay',
  status,
  linkId: 'link',
  linkSentAt: sentHoursAgo === null ? null : hoursAgo(sentHoursAgo),
});
const openCase = {
  id: 'case',
  status: 'OPEN' as const,
  source: 'CUSTOMER_REPORT' as const,
  createdAt: hoursAgo(1),
  job: null,
};
const partnerCase = { ...openCase, source: 'PARTNER_UNREACHABLE' as const, job: { id: 'job', done: false } };
const kinds = (input: AgentTripFacts) => planAgentCommands(input, NOW).map((c) => c.kind);

describe('Regeln des Buchungs-Agenten', () => {
  it('erinnert genau ab 24 Std., nicht vorher und nur bei offener Zahlung', () => {
    expect(kinds(facts({ payments: [payment('OPEN', 23.9)] }))).toEqual([]);
    expect(kinds(facts({ payments: [payment('OPEN', null)] }))).toEqual([]);
    expect(kinds(facts({ payments: [payment('PAID', 30)] }))).toEqual([]);
    expect(planAgentCommands(facts({ payments: [payment('OPEN', 24)] }), NOW)).toEqual([
      { kind: 'remind', paymentId: 'pay', key: 'agent:reminder:payment:pay:link:24h' },
    ]);
  });

  it('übergibt, wenn eine Ablehnung liegen bleibt – aber nicht, wenn schon ein Fall offen ist', () => {
    expect(kinds(facts({ payments: [payment('DECLINED', 1)] }))).toEqual([]);
    expect(kinds(facts({ payments: [payment('DECLINED', 25)] }))).toEqual(['handOver']);
    expect(kinds(facts({ payments: [payment('DECLINED', 25)], cases: [openCase] }))).not.toContain(
      'handOver',
    );
  });

  it('übergibt vor Ablauf der Reservierung, höchstens einmal je Reise', () => {
    const expiring = { reservedUntil: hoursAgo(-2) };
    expect(planAgentCommands(facts({ ...expiring, payments: [payment('DECLINED', 25)] }), NOW)).toEqual([
      { kind: 'handOver', reason: 'reservationExpiring', key: 'agent:handover:reservation:trip' },
    ]);
    expect(kinds(facts({ ...expiring, payments: [payment('PAID', 25)] }))).toEqual([]);
    expect(kinds(facts({ ...expiring, payments: [payment('OPEN', 1)], inPaymentPhase: false }))).toEqual([]);
  });

  it('schlägt im offenen Fall je abgelehntem Link einen neuen Zahlungslink vor', () => {
    expect(planAgentCommands(facts({ payments: [payment('DECLINED', 1)], cases: [openCase] }), NOW)).toEqual([
      {
        kind: 'suggestResend',
        caseId: 'case',
        paymentId: 'pay',
        linkId: 'link',
        key: 'agent:suggest:resend:case:pay:link',
      },
    ]);
    const resolved = { ...openCase, status: 'RESOLVED' as const };
    expect(kinds(facts({ payments: [payment('DECLINED', 1)], cases: [resolved] }))).toEqual([]);
  });

  it('wiederholt gescheiterte Partner-Aufträge nach 15 Min. und schließt den Fall nach Erfolg', () => {
    expect(kinds(facts({ cases: [{ ...partnerCase, createdAt: hoursAgo(0.2) }] }))).toEqual([]);
    expect(kinds(facts({ cases: [partnerCase] }))).toEqual(['retryJob']);
    expect(kinds(facts({ cases: [{ ...partnerCase, status: 'RETRYING' }] }))).toEqual([]);
    const done = { ...partnerCase, status: 'RETRYING' as const, job: { id: 'job', done: true } };
    expect(kinds(facts({ cases: [done] }))).toEqual(['resolveRetried']);
  });

  it('lässt gebuchte Reisen in Ruhe (nach Freigabe streckt die Plattform vor)', () => {
    expect(kinds(facts({ tripStatus: 'BOOKED', payments: [payment('OPEN', 48)] }))).toEqual([]);
  });

  it('Vorschlag: nur Vorgeschlagen → Übernommen', () => {
    expect(suggestionStatusMachine.transition('PROPOSED', 'ACCEPTED')).toBe('ACCEPTED');
    expect(() => suggestionStatusMachine.transition('ACCEPTED', 'PROPOSED')).toThrow();
  });
});
