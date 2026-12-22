import {
  approvalDecisionSchema,
  approvalRequestSchema,
  approvalStatusMachine,
  caseNoteSchema,
  caseStatusMachine,
  currentStep,
  decideAgentRequest,
  decideCase,
  reportProblemSchema,
  resendLinkSchema,
  suggestionStatusMachine,
  type CaseAction,
  type CaseFacts,
  type CurrentStep,
} from '@urlaub/domain';
import type { FastifyBaseLogger } from 'fastify';
import { appendAudit } from '../audit/audit-log.ts';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import type { PaymentProvider } from '../payments/payment-provider.ts';
import { renewPaymentLink } from '../payments/payment-links.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { actorRef, assertAllowed, TripAccess } from '../trips/trip-access.ts';
import { openCase, openCaseInProcess, TASK_RESOLVE_CASE } from './case-records.ts';
import { endPaymentPhase } from './resolution.ts';

const toIso = (date: Date) => date.toISOString().slice(0, 10);

/** Zeile in M4 „Offene Fälle“ */
export interface CaseRow {
  id: string;
  number: number;
  status: string;
  source: string;
  problem: string;
  createdAt: string;
  trip: {
    id: string;
    number: number;
    title: string;
    destination: string;
    departureDate: string | null;
    participantCount: number;
  };
  payments: { paid: number; declined: number; total: number };
}

/** Fallansicht M4 – Backoffice-DTO, enthält interne Notizen (nie in Kunden-Antworten) */
export interface CaseDetail extends CaseRow {
  reportedBy: { name: string; language: string } | null;
  currentStep: CurrentStep | null;
  awaitingResolution: boolean;
  paymentList: {
    id: string;
    name: string;
    language: string;
    status: string;
    method: string | null;
    amountCents: number;
  }[];
  bookings: { kind: string; status: string; partnerName: string; reservedUntil: string | null }[];
  notes: { authorName: string; text: string; at: string }[];
  approvals: ApprovalView[];
  /** Vorschläge des Buchungs-Agenten, die noch zutreffen: „Zahlungslink neu senden“ */
  suggestions: { id: string; name: string; language: string }[];
  history: { at: string; actorName: string; action: string; details: unknown }[];
  can: Record<'note' | 'resolve' | 'resendLink' | 'requestApproval' | 'acceptSuggestion', boolean>;
}

export interface ApprovalView {
  id: string;
  caseId: string;
  caseNumber: number;
  trip: { id: string; number: number; title: string; destination: string };
  reason: string;
  status: string;
  requestedByName: string;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  payments: { paid: number; total: number };
  /** Kann die anfragende Person entscheiden? Sonst Grund (z. B. ownRequest) – für Maske 5 */
  decision: { allowed: true } | { allowed: false; code: string };
}

const HISTORY_LIMIT = 50;

/**
 * Supportfall und Freigabe (Aufgabe 10, Masken 4 und 5). Jede Aktion fragt die Policy (packages/domain) und
 * schreibt ins AuditLog. Fälle und Freigaben werden nie gelöscht.
 */
export class CaseService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #provider: PaymentProvider;
  readonly #publicUrl: string;
  readonly #clock: () => Date;
  readonly #access: TripAccess;

  constructor(options: {
    db: Db;
    runner: ProcessRunner;
    provider: PaymentProvider;
    publicUrl: string;
    clock?: () => Date;
  }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#provider = options.provider;
    this.#publicUrl = options.publicUrl;
    this.#clock = options.clock ?? (() => new Date());
    this.#access = new TripAccess(this.#db, this.#clock);
  }

  /**
   * „Problem melden“ (Kund:in). Läuft gerade „Zahlung abwickeln“, unterbricht die Nachricht „Supportfall eröffnet“
   * den Teilprozess und das Buchungsmanagement übernimmt (Aufgabe 10).
   */
  async report(actor: RequestActor, tripId: string, body: unknown): Promise<{ number: number }> {
    const trip = await this.#access.authorize(actor, tripId, 'case.report');
    const { problem } = reportProblemSchema.parse(body);
    const already = await this.#db.supportCase.count({
      where: { tripId, reportedByTravelerId: actor.travelerId, status: { not: 'RESOLVED' } },
    });
    if (already > 0) throw new HttpError(409, 'Du hast bereits ein Problem gemeldet', 'alreadyReported');

    let number = 0;
    const create = async (tx: Prisma.TransactionClient) => {
      const created = await openCase(tx, {
        tripId,
        source: 'CUSTOMER_REPORT',
        problem,
        reportedByTravelerId: actor.travelerId,
        actor: actorRef(actor),
        actorRole: trip.myRole ?? 'TRAVELER',
      });
      number = created.number;
    };
    await openCaseInProcess(this.#db, this.#runner, tripId, create);
    return { number };
  }

  async list(
    actor: RequestActor,
    filter: { query?: string | undefined; status?: string | undefined },
  ): Promise<CaseRow[]> {
    assertAllowed(decideCase('cases.list', actor, null));
    const query = filter.query?.trim();
    const number = query && /^#?\d+$/.test(query) ? Number(query.replace('#', '')) : null;
    const rows = await this.#db.supportCase.findMany({
      where: {
        ...(filter.status !== 'all' && { status: { not: 'RESOLVED' } }),
        ...(query && {
          OR: [
            ...(number !== null ? [{ number }, { trip: { number } }] : []),
            { trip: { title: { contains: query, mode: 'insensitive' } } },
            { trip: { destination: { contains: query, mode: 'insensitive' } } },
          ],
        }),
      },
      include: caseInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map(toRow);
  }

  async detail(actor: RequestActor, caseId: string): Promise<CaseDetail> {
    assertAllowed(decideCase('case.read', actor, null));
    const record = await this.#db.supportCase.findUnique({
      where: { id: caseId },
      include: {
        ...caseInclude,
        reportedBy: { select: { name: true, language: true } },
        notes: { orderBy: { createdAt: 'desc' } },
        approvals: { orderBy: { requestedAt: 'desc' } },
        suggestions: { include: suggestionPayment, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!record) throw new HttpError(404, 'Fall nicht gefunden');
    const [trip, instance] = await Promise.all([
      this.#db.trip.findUniqueOrThrow({
        where: { id: record.tripId },
        include: {
          payments: { include: { traveler: { select: { name: true, language: true } } } },
          bookings: { include: { partner: { select: { name: true } } }, orderBy: { kind: 'asc' } },
          auditEntries: { orderBy: { createdAt: 'desc' }, take: HISTORY_LIMIT },
        },
      }),
      this.#db.processInstance.findUnique({ where: { businessKey: record.tripId } }),
    ]);
    const facts = this.#facts(record, instance?.activeSteps ?? []);
    const allowed = (action: CaseAction, extra: Partial<CaseFacts> = {}) =>
      decideCase(action, actor, { ...facts, ...extra }).allowed;

    return {
      ...toRow(record),
      reportedBy: record.reportedBy,
      currentStep: instance ? currentStep(instance.activeSteps) : null,
      awaitingResolution: facts.awaitingResolution,
      paymentList: trip.payments
        .map((p) => ({
          id: p.id,
          name: p.traveler.name,
          language: p.traveler.language,
          status: p.status,
          method: p.method,
          amountCents: p.amountCents,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      bookings: trip.bookings.map((b) => ({
        kind: b.kind,
        status: b.status,
        partnerName: b.partner.name,
        reservedUntil: b.reservedUntil?.toISOString() ?? null,
      })),
      notes: record.notes.map((n) => ({
        authorName: n.authorName,
        text: n.text,
        at: n.createdAt.toISOString(),
      })),
      approvals: record.approvals.map((a) =>
        this.#approvalView(
          actor,
          a,
          record,
          record.trip,
          trip.payments.map((p) => p.status),
        ),
      ),
      suggestions: record.suggestions
        .filter((s) => record.status !== 'RESOLVED' && s.status === 'PROPOSED' && stillApplies(s))
        .map((s) => ({ id: s.id, name: s.payment.traveler.name, language: s.payment.traveler.language })),
      history: trip.auditEntries.map((e) => ({
        at: e.createdAt.toISOString(),
        actorName: e.actorName,
        action: e.action,
        details: e.details,
      })),
      can: {
        note: allowed('case.note'),
        resolve: allowed('case.resolve'),
        resendLink: allowed('payment.resendLink', { paymentResendable: true }),
        requestApproval: allowed('approval.request'),
        acceptSuggestion: decideAgentRequest(actor, {
          action: 'suggestion.accept',
          caseStatus: record.status,
          suggestionStatus: 'PROPOSED',
          stillApplies: true,
        }).allowed,
      },
    };
  }

  async addNote(actor: RequestActor, caseId: string, body: unknown): Promise<void> {
    const record = await this.#authorize(actor, caseId, 'case.note');
    const { text } = caseNoteSchema.parse(body);
    await this.#db.$transaction(async (tx) => {
      await tx.caseNote.create({
        data: { caseId, authorAccountId: actor.accountId, authorName: actor.displayName, text },
      });
      await appendAudit(tx, {
        tripId: record.tripId,
        actor: actorRef(actor),
        actorRole: actor.globalRole ?? 'UNKNOWN',
        action: 'case.noteAdded',
        entityType: 'SupportCase',
        entityId: caseId,
        // Inhalt der Notiz bleibt in der Notiz – der Verlauf nennt nur, dass es eine gibt.
        details: { number: record.number },
      });
    });
  }

  /** Fall „Erledigt“ ohne Prozessschritt – z. B. Frage geklärt. Aufgabe 10 endet nur mit Zahlung oder Freigabe. */
  async resolve(actor: RequestActor, caseId: string, idempotencyKey?: string): Promise<void> {
    const record = await this.#authorize(actor, caseId, 'case.resolve');
    await this.#db.$transaction(async (tx) => {
      const { count } = await tx.supportCase.updateMany({
        where: { id: caseId, status: record.status },
        data: { status: caseStatusMachine.transition(record.status, 'RESOLVED'), resolvedAt: this.#clock() },
      });
      if (count === 0) throw new HttpError(409, 'Der Fall wurde gleichzeitig geändert', 'conflict');
      await appendAudit(tx, {
        tripId: record.tripId,
        actor: actorRef(actor),
        actorRole: actor.globalRole ?? 'UNKNOWN',
        action: 'case.resolved',
        entityType: 'SupportCase',
        entityId: caseId,
        details: { number: record.number },
        ...(idempotencyKey && { idempotencyKey }),
      });
    });
  }

  /** „Zahlungslink neu senden (EN)“ bzw. „Andere Zahlart“ für einen Anteil der Reise dieses Falls */
  async resendLink(actor: RequestActor, caseId: string, paymentId: string, body: unknown): Promise<void> {
    const { withoutCard } = resendLinkSchema.parse(body ?? {});
    const payment = await this.#db.payment.findUnique({ where: { id: paymentId } });
    const record = await this.#loadCase(caseId);
    if (!payment || payment.tripId !== record.tripId) throw new HttpError(404, 'Zahlung nicht gefunden');
    const facts = { ...(await this.#factsFor(record)), paymentResendable: payment.status !== 'PAID' };
    assertAllowed(decideCase('payment.resendLink', actor, facts));
    await renewPaymentLink({
      db: this.#db,
      provider: this.#provider,
      publicUrl: this.#publicUrl,
      paymentId,
      withoutCard,
      actor: actorRef(actor),
      actorRole: actor.globalRole ?? 'UNKNOWN',
    });
  }

  /**
   * „Übernehmen“: Ein Mensch bestätigt den Vorschlag des Agenten, der neue Zahlungslink geht raus. Vorschlag und Link
   * ändern sich gemeinsam; ein zweiter Klick findet den Vorschlag schon übernommen (409) und sendet nichts.
   */
  async acceptSuggestion(actor: RequestActor, caseId: string, suggestionId: string): Promise<void> {
    if (!actor.globalRole) throw new HttpError(403, 'Keine Berechtigung');
    const suggestion = await this.#db.agentSuggestion.findUnique({
      where: { id: suggestionId },
      include: { supportCase: true, ...suggestionPayment },
    });
    if (!suggestion || suggestion.caseId !== caseId) throw new HttpError(404, 'Vorschlag nicht gefunden');
    assertAllowed(
      decideAgentRequest(actor, {
        action: 'suggestion.accept',
        caseStatus: suggestion.supportCase.status,
        suggestionStatus: suggestion.status,
        stillApplies: stillApplies(suggestion),
      }),
    );
    await renewPaymentLink({
      db: this.#db,
      provider: this.#provider,
      publicUrl: this.#publicUrl,
      paymentId: suggestion.paymentId,
      withoutCard: false,
      actor: actorRef(actor),
      actorRole: actor.globalRole,
      idempotencyKey: `suggestion:accept:${suggestionId}`,
      expectedLinkId: suggestion.providerLinkId,
      alsoInTransaction: async (tx) => {
        const { count } = await tx.agentSuggestion.updateMany({
          where: { id: suggestionId, status: 'PROPOSED' },
          data: {
            status: suggestionStatusMachine.transition('PROPOSED', 'ACCEPTED'),
            acceptedAt: this.#clock(),
          },
        });
        if (count === 0) throw new HttpError(409, 'Vorschlag schon übernommen', 'suggestionOutdated');
      },
    });
  }

  /** „Freigabe beantragen“: Buchung trotz offener Zahlung – entscheidet die Leitung (Vier-Augen) */
  async requestApproval(actor: RequestActor, caseId: string, body: unknown): Promise<{ id: string }> {
    const record = await this.#authorize(actor, caseId, 'approval.request');
    const { reason } = approvalRequestSchema.parse(body);
    return this.#db.$transaction(async (tx) => {
      const approval = await tx.approval.create({
        data: {
          tripId: record.tripId,
          caseId,
          requestedByAccountId: actor.accountId,
          requestedByName: actor.displayName,
          reason,
        },
      });
      await appendAudit(tx, {
        tripId: record.tripId,
        actor: actorRef(actor),
        actorRole: actor.globalRole ?? 'UNKNOWN',
        action: 'approval.requested',
        entityType: 'Approval',
        entityId: approval.id,
        details: { number: record.number },
      });
      return { id: approval.id };
    });
  }

  /** Maske 5: offene (oder alle) Freigaben – mit Hinweis, ob die angemeldete Person entscheiden darf */
  async listApprovals(actor: RequestActor, status: string | undefined): Promise<ApprovalView[]> {
    assertAllowed(decideCase('cases.list', actor, null));
    const approvals = await this.#db.approval.findMany({
      where: status === 'all' ? {} : { status: 'REQUESTED' },
      include: {
        supportCase: true,
        trip: { include: { payments: { select: { status: true } } } },
      },
      orderBy: { requestedAt: 'desc' },
      take: 100,
    });
    return approvals.map((a) =>
      this.#approvalView(
        actor,
        a,
        a.supportCase,
        a.trip,
        a.trip.payments.map((p) => p.status),
      ),
    );
  }

  /**
   * „Freigeben“ / „Ablehnen“. Erteilt → Aufgabe 10 erledigt, die Plattform bestätigt die Buchungen, die Zahlung
   * bleibt offen (Plattform streckt vor). Status der Freigabe und Prozessschritt ändern sich gemeinsam oder gar nicht.
   */
  async decideApproval(
    actor: RequestActor,
    approvalId: string,
    body: unknown,
    log?: FastifyBaseLogger,
  ): Promise<void> {
    const { decision } = approvalDecisionSchema.parse(body);
    const approval = await this.#db.approval.findUnique({
      where: { id: approvalId },
      include: { supportCase: true },
    });
    if (!approval) throw new HttpError(404, 'Freigabe nicht gefunden');
    const facts = {
      ...(await this.#factsFor(approval.supportCase)),
      approval: { requestedByAccountId: approval.requestedByAccountId, status: approval.status },
    };
    assertAllowed(decideCase('approval.decide', actor, facts));

    const record = async (tx: Prisma.TransactionClient) => {
      const { count } = await tx.approval.updateMany({
        where: { id: approvalId, status: 'REQUESTED' },
        data: {
          status: approvalStatusMachine.transition('REQUESTED', decision),
          decidedByAccountId: actor.accountId,
          decidedByName: actor.displayName,
          decidedAt: this.#clock(),
        },
      });
      if (count === 0)
        throw new HttpError(409, 'Über diese Freigabe wurde schon entschieden', 'approvalDecided');
      await appendAudit(tx, {
        tripId: approval.tripId,
        actor: actorRef(actor),
        actorRole: actor.globalRole ?? 'UNKNOWN',
        action: decision === 'GRANTED' ? 'approval.granted' : 'approval.rejected',
        entityType: 'Approval',
        entityId: approvalId,
        details: { number: approval.supportCase.number },
      });
    };

    if (decision === 'REJECTED' || !facts.awaitingResolution) {
      await this.#db.$transaction((tx) => record(tx));
      return;
    }
    const done = await endPaymentPhase({
      db: this.#db,
      runner: this.#runner,
      tripId: approval.tripId,
      reason: 'approvalGranted',
      clock: this.#clock,
      actor: actorRef(actor),
      actorRole: actor.globalRole ?? 'UNKNOWN',
      log,
      alsoInTransaction: record,
    });
    if (!done) throw new HttpError(409, 'Der Prozess ist nicht mehr bei Aufgabe 10', 'approvalNotPossible');
  }

  async #loadCase(caseId: string) {
    const record = await this.#db.supportCase.findUnique({ where: { id: caseId } });
    if (!record) throw new HttpError(404, 'Fall nicht gefunden');
    return record;
  }

  async #authorize(actor: RequestActor, caseId: string, action: CaseAction) {
    // Kund:innen bekommen 403 vor jeder Datenbankabfrage – Fallnummern sind kein Geheimnis, Inhalte schon.
    if (!actor.globalRole) throw new HttpError(403, 'Keine Berechtigung');
    const record = await this.#loadCase(caseId);
    assertAllowed(decideCase(action, actor, await this.#factsFor(record)));
    return record;
  }

  async #factsFor(record: { id: string; tripId: string; status: CaseFacts['status'] }): Promise<CaseFacts> {
    const instance = await this.#db.processInstance.findUnique({ where: { businessKey: record.tripId } });
    const pending = await this.#db.approval.count({ where: { caseId: record.id, status: 'REQUESTED' } });
    return { ...this.#facts(record, instance?.activeSteps ?? []), pendingApproval: pending > 0 };
  }

  #facts(
    record: { status: CaseFacts['status']; approvals?: { status: string }[] },
    activeSteps: string[],
  ): CaseFacts {
    return {
      status: record.status,
      awaitingResolution: activeSteps.includes(TASK_RESOLVE_CASE),
      pendingApproval: (record.approvals ?? []).some((a) => a.status === 'REQUESTED'),
    };
  }

  #approvalView(
    actor: RequestActor,
    approval: {
      id: string;
      caseId: string;
      reason: string;
      status: 'REQUESTED' | 'GRANTED' | 'REJECTED';
      requestedByAccountId: string;
      requestedByName: string;
      requestedAt: Date;
      decidedByName: string | null;
      decidedAt: Date | null;
    },
    supportCase: { number: number; status: CaseFacts['status'] },
    trip: { id: string; number: number; title: string; destination: string },
    paymentStatuses: string[],
  ): ApprovalView {
    const decision = decideCase('approval.decide', actor, {
      status: supportCase.status,
      awaitingResolution: true,
      pendingApproval: true,
      approval: { requestedByAccountId: approval.requestedByAccountId, status: approval.status },
    });
    return {
      id: approval.id,
      caseId: approval.caseId,
      caseNumber: supportCase.number,
      trip: { id: trip.id, number: trip.number, title: trip.title, destination: trip.destination },
      reason: approval.reason,
      status: approval.status,
      requestedByName: approval.requestedByName,
      requestedAt: approval.requestedAt.toISOString(),
      decidedByName: approval.decidedByName,
      decidedAt: approval.decidedAt?.toISOString() ?? null,
      payments: { paid: paymentStatuses.filter((s) => s === 'PAID').length, total: paymentStatuses.length },
      decision: decision.allowed
        ? { allowed: true }
        : { allowed: false, code: decision.code ?? decision.reason },
    };
  }
}

const suggestionPayment = {
  payment: { include: { traveler: { select: { name: true, language: true } } } },
} as const;

/** Ein Vorschlag gilt, solange genau der abgelehnte Link noch der aktuelle ist. */
const stillApplies = (suggestion: {
  providerLinkId: string;
  payment: { status: string; providerLinkId: string | null };
}) =>
  suggestion.payment.status === 'DECLINED' && suggestion.payment.providerLinkId === suggestion.providerLinkId;

const caseInclude = {
  trip: {
    include: {
      participations: { select: { id: true } },
      payments: { select: { status: true } },
    },
  },
  approvals: { select: { status: true } },
} as const;

type CaseWithTrip = Prisma.SupportCaseGetPayload<{ include: typeof caseInclude }>;

function toRow(record: CaseWithTrip): CaseRow {
  const statuses = record.trip.payments.map((p) => p.status);
  return {
    id: record.id,
    number: record.number,
    status: record.status,
    source: record.source,
    problem: record.problem,
    createdAt: record.createdAt.toISOString(),
    trip: {
      id: record.trip.id,
      number: record.trip.number,
      title: record.trip.title,
      destination: record.trip.destination,
      departureDate: record.trip.departureDate ? toIso(record.trip.departureDate) : null,
      participantCount: record.trip.participations.length,
    },
    payments: {
      paid: statuses.filter((s) => s === 'PAID').length,
      declined: statuses.filter((s) => s === 'DECLINED').length,
      total: statuses.length,
    },
  };
}
