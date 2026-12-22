import { defineStateMachine } from './state-machine.ts';
import type { PaymentStatus } from './payments.ts';
import type { CaseSource, CaseStatus } from './support-cases.ts';
import type { TripStatus } from './trip-status.ts';

const HOUR_MS = 3_600_000;

/** Erinnerung bzw. Übergabe, wenn 24 Std. nach dem Zahlungslink nichts passiert ist (04-user-flows.md) */
export const AGENT_PAYMENT_WAIT_MS = 24 * HOUR_MS;
/** So lange vor Ablauf der Reservierung übergibt der Agent an das Buchungsmanagement */
export const AGENT_RESERVATION_LEAD_MS = 2 * HOUR_MS;
/** So lange wartet der Agent, bevor er einen gescheiterten Partner-Auftrag einmal wiederholt */
export const AGENT_RETRY_DELAY_MS = HOUR_MS / 4;

/** Vorschlag des Agenten: Vorgeschlagen → Übernommen (durch einen Menschen) */
export const SUGGESTION_STATUSES = ['PROPOSED', 'ACCEPTED'] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export const suggestionStatusMachine = defineStateMachine<SuggestionStatus>('Vorschlag', {
  PROPOSED: ['ACCEPTED'],
  ACCEPTED: [],
});

/** Stand einer Reise, wie der Agent ihn sieht – ohne Namen und Texte, die Regeln brauchen sie nicht */
export interface AgentTripFacts {
  tripId: string;
  tripStatus: TripStatus;
  /** Der Teilprozess „Zahlung abwickeln“ läuft (noch kein Fall, Frist nicht abgelaufen) */
  inPaymentPhase: boolean;
  payments: { id: string; status: PaymentStatus; linkId: string | null; linkSentAt: Date | null }[];
  /** Frühestes Ende einer noch nicht bestätigten Reservierung */
  reservedUntil: Date | null;
  cases: {
    id: string;
    status: CaseStatus;
    source: CaseSource;
    createdAt: Date;
    /** Nur bei „Partner nicht erreichbar“: der gescheiterte Auftrag und ob er inzwischen erledigt ist */
    job: { id: string; done: boolean } | null;
  }[];
}

export type HandOverReason = 'paymentDeclined' | 'reservationExpiring';

/** `key` ist der Idempotenz-Schlüssel: fest aus Regel und Objekt, damit eine Wiederholung nichts doppelt ausführt. */
export type AgentCommand = { key: string } & (
  | { kind: 'remind'; paymentId: string }
  | { kind: 'handOver'; reason: HandOverReason }
  | { kind: 'suggestResend'; caseId: string; paymentId: string; linkId: string }
  | { kind: 'retryJob'; caseId: string; jobId: string }
  | { kind: 'resolveRetried'; caseId: string }
);

/**
 * Die Regeln des Buchungs-Agenten: aus dem Stand einer Reise folgt, was jetzt zu tun ist. Rein und ohne
 * Seiteneffekte; ob eine Aktion erlaubt ist, entscheidet danach die Policy (agent-policy.ts).
 */
export function planAgentCommands(facts: AgentTripFacts, now: Date): AgentCommand[] {
  const commands: AgentCommand[] = [];
  const openCases = facts.cases.filter((c) => c.status !== 'RESOLVED');

  if (facts.tripStatus === 'PLAN_FIXED') {
    const overdue = facts.payments.filter(
      (p) => p.linkSentAt && now.getTime() - p.linkSentAt.getTime() >= AGENT_PAYMENT_WAIT_MS,
    );
    for (const payment of overdue.filter((p) => p.status === 'OPEN')) {
      commands.push({
        kind: 'remind',
        paymentId: payment.id,
        key: `agent:reminder:payment:${payment.id}:${payment.linkId}:24h`,
      });
    }

    // Übergeben: höchstens ein Fall je Reise und nur, solange noch niemand dran ist.
    if (facts.inPaymentPhase && openCases.length === 0) {
      const stuck = overdue.find((p) => p.status === 'DECLINED');
      const expiring =
        facts.reservedUntil !== null &&
        facts.reservedUntil.getTime() - now.getTime() <= AGENT_RESERVATION_LEAD_MS &&
        facts.payments.some((p) => p.status !== 'PAID');
      if (expiring) {
        commands.push({
          kind: 'handOver',
          reason: 'reservationExpiring',
          key: `agent:handover:reservation:${facts.tripId}`,
        });
      } else if (stuck) {
        commands.push({
          kind: 'handOver',
          reason: 'paymentDeclined',
          key: `agent:handover:payment:${stuck.id}:${stuck.linkId}`,
        });
      }
    }

    // Vorschlagen: je Zahlungslink einmal, im ältesten offenen Fall der Reise.
    const oldest = [...openCases].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    if (oldest) {
      for (const { id, linkId, status } of facts.payments) {
        if (status !== 'DECLINED' || !linkId) continue;
        commands.push({
          kind: 'suggestResend',
          caseId: oldest.id,
          paymentId: id,
          linkId,
          key: `agent:suggest:resend:${oldest.id}:${id}:${linkId}`,
        });
      }
    }
  }

  for (const { id, status, source, createdAt, job } of openCases) {
    if (source !== 'PARTNER_UNREACHABLE' || !job) continue;
    if (status === 'OPEN' && now.getTime() - createdAt.getTime() >= AGENT_RETRY_DELAY_MS) {
      commands.push({ kind: 'retryJob', caseId: id, jobId: job.id, key: `agent:retry:job:${job.id}` });
    }
    if (status === 'RETRYING' && job.done) {
      commands.push({ kind: 'resolveRetried', caseId: id, key: `agent:retried:case:${id}` });
    }
  }
  return commands;
}
