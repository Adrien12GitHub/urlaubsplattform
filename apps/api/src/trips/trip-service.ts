import { randomUUID } from 'node:crypto';
import {
  createTripSchema,
  currentStep,
  dateRangeIssue,
  decideTrip,
  decideTripCreate,
  isVoteRunning,
  leadingProposal,
  PLANNING_TASK_IDS,
  tallyProposals,
  todayIso,
  TRIP_STATUS_MILESTONE,
  tripStatusMachine,
  type ActionContext,
  type CurrentStep,
  type DateRange,
  type Decision,
  type ParticipationRole,
  type ProposalTally,
  type TripAction,
  type TripFacts,
  type TripStatus,
} from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { HttpError, InputError } from '../http-error.ts';
import { ProcessConflictError, type ProcessRunner } from '../process/process-runner.ts';

export interface TripSummary {
  id: string;
  number: number;
  title: string;
  destination: string;
  status: TripStatus;
  myRole: ParticipationRole;
  participantCount: number;
  departureDate: string | null;
  returnDate: string | null;
}

export interface ParticipantPublic {
  id: string;
  /** Von Mitreisenden nur der Name (Fußnote ¹) */
  name: string;
  role: ParticipationRole;
  isMe: boolean;
}

export interface HistoryEntry {
  at: string;
  actorName: string;
  action: string;
  details: unknown;
}

export interface TripDetail extends Omit<TripSummary, 'myRole'> {
  myRole: ParticipationRole | null;
  budgetPerPersonCents: number;
  voteEndsAt: string;
  voteRunning: boolean;
  activities: string[];
  participants: ParticipantPublic[];
  /** null, wenn die Rolle Terminvorschläge nicht lesen darf */
  proposals: (ProposalTally & { createdByMe: boolean })[] | null;
  leadingProposalId: string | null;
  currentStep: CurrentStep | null;
  processVersion: number;
  /** Komfort für die Oberfläche – geschützt wird ausschließlich serverseitig */
  can: Record<Exclude<TripAction, 'trip.create' | 'trip.read' | 'proposals.read'>, boolean>;
  history: HistoryEntry[];
}

const UI_ACTIONS = [
  'trip.delete',
  'participant.invite',
  'participant.remove',
  'participant.leave',
  'proposal.create',
  'proposal.delete',
  'vote.cast',
  'vote.close',
  'vote.reopen',
  'activity.add',
] as const;

const HISTORY_LIMIT = 30;
const MIN_PARTICIPANTS = 2;

type Tx = Prisma.TransactionClient;

const toIso = (date: Date): string => date.toISOString().slice(0, 10);
const fromIso = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

interface LoadedTrip {
  id: string;
  status: TripStatus;
  voteEndsAt: Date;
  myRole: ParticipationRole | null;
  myParticipationId: string | null;
}

/**
 * Anwendungsfälle rund um Reise, Teilnahme und Terminabstimmung. Reihenfolge je Kommando:
 * Fakten laden → Policy entscheiden → in einer Transaktion ändern und protokollieren (AuditLog).
 * Kommandos, die den Prozess bewegen, laufen über den ProcessRunner – Fachdaten und Engine-Zustand gemeinsam.
 */
export class TripService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #clock: () => Date;

  constructor(options: { db: Db; runner: ProcessRunner; clock?: () => Date }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#clock = options.clock ?? (() => new Date());
  }

  async listMine(actor: RequestActor): Promise<TripSummary[]> {
    assertAllowed(decideTripCreate(actor)); // gleiche Regel: Kundenansicht nur für Reisende
    const participations = await this.#db.participation.findMany({
      where: { travelerId: actor.travelerId! },
      include: { trip: { include: { _count: { select: { participations: true } } } } },
      orderBy: { trip: { createdAt: 'desc' } },
    });
    return participations.map(({ trip, role }) => ({
      id: trip.id,
      number: trip.number,
      title: trip.title,
      destination: trip.destination,
      status: trip.status,
      myRole: role,
      participantCount: trip._count.participations,
      departureDate: trip.departureDate ? toIso(trip.departureDate) : null,
      returnDate: trip.returnDate ? toIso(trip.returnDate) : null,
    }));
  }

  async create(actor: RequestActor, body: unknown): Promise<string> {
    assertAllowed(decideTripCreate(actor));
    const now = this.#clock();
    const input = createTripSchema(now, actor.email ?? undefined).parse(body);
    const organizerId = actor.travelerId!;
    const tripId = randomUUID();

    await this.#runner.start(tripId, {
      inTransaction: async (tx) => {
        const travelerIds: string[] = [];
        for (const participant of input.participants) {
          // Bestehende Profile anderer Personen werden nicht überschrieben (Fußnote ¹: nur das eigene Profil ändern).
          const traveler = await tx.traveler.upsert({
            where: { email: participant.email },
            create: participant,
            update: {},
          });
          travelerIds.push(traveler.id);
        }
        await tx.trip.create({
          data: {
            id: tripId,
            title: input.title,
            destination: input.destination,
            budgetPerPersonCents: input.budgetPerPersonCents,
            voteEndsAt: new Date(input.voteEndsAt),
            participations: {
              create: [
                { travelerId: organizerId, role: 'ORGANIZER' },
                ...travelerIds.map((travelerId) => ({ travelerId, role: 'TRAVELER' as const })),
              ],
            },
            proposals: {
              create: input.proposals.map((p) => ({
                startDate: fromIso(p.startDate),
                endDate: fromIso(p.endDate),
                createdById: organizerId,
              })),
            },
          },
        });
        await appendAudit(tx, {
          tripId,
          actor: actorRef(actor),
          actorRole: 'ORGANIZER',
          action: 'trip.created',
          entityType: 'Trip',
          entityId: tripId,
          details: { participantCount: travelerIds.length + 1, proposalCount: input.proposals.length },
        });
      },
    });
    return tripId;
  }

  async detail(actor: RequestActor, tripId: string): Promise<TripDetail> {
    const trip = await this.#authorize(actor, tripId, 'trip.read');
    const now = this.#clock();
    const facts = toFacts(trip);
    const record = await this.#db.trip.findUniqueOrThrow({
      where: { id: tripId },
      include: {
        participations: { include: { traveler: { select: { name: true } } } },
        proposals: { include: { votes: { select: { travelerId: true } } } },
        auditEntries: { orderBy: { createdAt: 'desc' }, take: HISTORY_LIMIT },
      },
    });
    const instance = await this.#db.processInstance.findUnique({ where: { businessKey: tripId } });

    const canReadProposals = decideTrip('proposals.read', actor, facts, { now }).allowed;
    const proposals = canReadProposals
      ? tallyProposals(
          record.proposals.map((p) => ({
            id: p.id,
            startDate: toIso(p.startDate),
            endDate: toIso(p.endDate),
            voterIds: p.votes.map((v) => v.travelerId),
          })),
          actor.travelerId ?? '',
        ).map((tally) => ({
          ...tally,
          createdByMe: record.proposals.some((p) => p.id === tally.id && p.createdById === actor.travelerId),
        }))
      : null;

    const can = Object.fromEntries(
      UI_ACTIONS.map((action) => [action, decideTrip(action, actor, facts, { now }).allowed]),
    ) as TripDetail['can'];

    return {
      id: record.id,
      number: record.number,
      title: record.title,
      destination: record.destination,
      status: record.status,
      myRole: trip.myRole,
      participantCount: record.participations.length,
      departureDate: record.departureDate ? toIso(record.departureDate) : null,
      returnDate: record.returnDate ? toIso(record.returnDate) : null,
      budgetPerPersonCents: record.budgetPerPersonCents,
      voteEndsAt: record.voteEndsAt.toISOString(),
      voteRunning: record.status === 'PLANNING' && isVoteRunning(record.voteEndsAt, now),
      activities: record.activities,
      participants: record.participations
        .map((p) => ({
          id: p.id,
          name: p.traveler.name,
          role: p.role,
          isMe: p.travelerId === actor.travelerId,
        }))
        .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'ORGANIZER' ? -1 : 1)),
      proposals,
      leadingProposalId: proposals ? (leadingProposal(proposals)?.id ?? null) : null,
      currentStep: instance ? currentStep(instance.activeSteps) : null,
      processVersion: instance?.version ?? 0,
      can,
      history: record.auditEntries.map((entry) => ({
        at: entry.createdAt.toISOString(),
        actorName: entry.actorName,
        action: entry.action,
        details: entry.details,
      })),
    };
  }

  async delete(actor: RequestActor, tripId: string): Promise<void> {
    const trip = await this.#authorize(actor, tripId, 'trip.delete');
    await this.#db.$transaction(async (tx) => {
      const { count } = await tx.trip.deleteMany({ where: { id: tripId, status: trip.status } });
      if (count === 0) throw new ProcessConflictError();
      await tx.processInstance.deleteMany({ where: { businessKey: tripId } });
      // Eintrag ohne Reisebezug, damit er die Löschung überdauert
      await appendAudit(tx, {
        tripId: null,
        actor: actorRef(actor),
        actorRole: 'ORGANIZER',
        action: 'trip.deleted',
        entityType: 'Trip',
        entityId: tripId,
      });
    });
  }

  async invite(
    actor: RequestActor,
    tripId: string,
    input: { name: string; email: string; language: 'de' | 'en' },
  ) {
    await this.#authorize(actor, tripId, 'participant.invite');
    await this.#db.$transaction(async (tx) => {
      const traveler = await tx.traveler.upsert({ where: { email: input.email }, create: input, update: {} });
      const existing = await tx.participation.findUnique({
        where: { tripId_travelerId: { tripId, travelerId: traveler.id } },
      });
      if (existing) throw new InputError([{ path: 'email', message: 'emailDuplicate' }]);
      const participation = await tx.participation.create({
        data: { tripId, travelerId: traveler.id, role: 'TRAVELER' },
      });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: 'ORGANIZER',
        action: 'participant.invited',
        entityType: 'Participation',
        entityId: participation.id,
        details: { name: traveler.name },
      });
    });
  }

  /** Organisator/in entfernt jemanden – oder Mitreisende treten selbst aus (eigene Teilnahme). */
  async removeParticipant(actor: RequestActor, tripId: string, participationId: string): Promise<void> {
    const trip = await this.#authorizeVisible(actor, tripId);
    const leaving = participationId === trip.myParticipationId;
    assertAllowed(this.#decide(leaving ? 'participant.leave' : 'participant.remove', actor, trip));

    await this.#db.$transaction(async (tx) => {
      const target = await tx.participation.findFirst({
        where: { id: participationId, tripId },
        include: { traveler: { select: { name: true } } },
      });
      if (!target) throw new HttpError(404, 'Teilnahme nicht gefunden');
      if (target.role === 'ORGANIZER')
        throw new HttpError(403, 'Die Organisatorin kann nicht entfernt werden');
      const count = await tx.participation.count({ where: { tripId } });
      if (count <= MIN_PARTICIPANTS)
        throw new HttpError(409, 'Eine Reise braucht mindestens zwei Teilnehmende');

      // Stimmen gehören zur Teilnahme – wer nicht mehr mitfährt, zählt nicht mehr mit.
      await tx.vote.deleteMany({ where: { travelerId: target.travelerId, proposal: { tripId } } });
      await tx.participation.delete({ where: { id: target.id } });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: trip.myRole!,
        action: leaving ? 'participant.left' : 'participant.removed',
        entityType: 'Participation',
        entityId: target.id,
        details: { name: target.traveler.name },
      });
    });
  }

  async addProposal(actor: RequestActor, tripId: string, range: DateRange): Promise<void> {
    const trip = await this.#authorize(actor, tripId, 'proposal.create');
    const issue = dateRangeIssue(range, trip.voteEndsAt, this.#clock());
    if (issue) throw new InputError([{ path: 'startDate', message: issue }]);

    await this.#db.$transaction(async (tx) => {
      const duplicate = await tx.dateProposal.findFirst({
        where: { tripId, startDate: fromIso(range.startDate), endDate: fromIso(range.endDate) },
      });
      if (duplicate) throw new InputError([{ path: 'startDate', message: 'proposalDuplicate' }]);
      const proposal = await tx.dateProposal.create({
        data: {
          tripId,
          startDate: fromIso(range.startDate),
          endDate: fromIso(range.endDate),
          createdById: actor.travelerId!,
        },
      });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: trip.myRole!,
        action: 'proposal.added',
        entityType: 'DateProposal',
        entityId: proposal.id,
        details: { startDate: range.startDate, endDate: range.endDate },
      });
    });
  }

  async deleteProposal(actor: RequestActor, tripId: string, proposalId: string): Promise<void> {
    const trip = await this.#authorizeVisible(actor, tripId);
    const proposal = await this.#findProposal(tripId, proposalId);
    const ownsProposal = proposal.createdById === actor.travelerId;
    assertAllowed(this.#decide('proposal.delete', actor, trip, { ownsProposal }));

    await this.#db.$transaction(async (tx) => {
      if ((await tx.dateProposal.count({ where: { tripId } })) <= 1) {
        throw new HttpError(409, 'Der letzte Terminvorschlag kann nicht gelöscht werden');
      }
      await tx.dateProposal.delete({ where: { id: proposal.id } });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: trip.myRole!,
        action: 'proposal.deleted',
        entityType: 'DateProposal',
        entityId: proposal.id,
        details: { startDate: toIso(proposal.startDate), endDate: toIso(proposal.endDate) },
      });
    });
  }

  /** Zusage setzen oder zurücknehmen; mehrfaches Setzen ändert nichts (idempotent). */
  async setVote(actor: RequestActor, tripId: string, proposalId: string, yes: boolean): Promise<void> {
    const trip = await this.#authorize(actor, tripId, 'vote.cast');
    const proposal = await this.#findProposal(tripId, proposalId);
    const key = { proposalId_travelerId: { proposalId: proposal.id, travelerId: actor.travelerId! } };

    await this.#db.$transaction(async (tx) => {
      const existing = await tx.vote.findUnique({ where: key });
      if (yes === Boolean(existing)) return;
      if (yes) await tx.vote.create({ data: { proposalId: proposal.id, travelerId: actor.travelerId! } });
      else await tx.vote.delete({ where: key });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: trip.myRole!,
        action: yes ? 'vote.cast' : 'vote.withdrawn',
        entityType: 'DateProposal',
        entityId: proposal.id,
        details: { startDate: toIso(proposal.startDate), endDate: toIso(proposal.endDate) },
      });
    });
  }

  async addActivity(actor: RequestActor, tripId: string, text: string): Promise<void> {
    const trip = await this.#authorize(actor, tripId, 'activity.add');
    await this.#db.$transaction(async (tx) => {
      await tx.trip.update({ where: { id: tripId }, data: { activities: { push: text } } });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: trip.myRole!,
        action: 'activity.added',
        entityType: 'Trip',
        entityId: tripId,
        details: { text },
      });
    });
  }

  /**
   * Gateway „Sind alle zufrieden?“ = Ja (A8): Termin wird Hinreise/Rückreise, die Engine schließt die Aufgaben 1–4
   * ab und erreicht den Meilenstein „Reiseplan steht“.
   */
  async closeVote(actor: RequestActor, tripId: string, proposalId: string): Promise<void> {
    const trip = await this.#authorize(actor, tripId, 'vote.close');
    const proposal = await this.#findProposal(tripId, proposalId);

    await this.#runner.trigger(tripId, planningTasks(), {
      decisions: { alleZufrieden: true, angebotGewaehlt: false },
      inTransaction: async (tx, snapshot) => {
        await tx.trip.update({
          where: { id: tripId },
          data: { departureDate: proposal.startDate, returnDate: proposal.endDate },
        });
        await appendAudit(tx, {
          tripId,
          actor: actorRef(actor),
          actorRole: 'ORGANIZER',
          action: 'vote.closed',
          entityType: 'DateProposal',
          entityId: proposal.id,
          details: { startDate: toIso(proposal.startDate), endDate: toIso(proposal.endDate) },
        });
        await applyMilestones(tx, tripId, trip.status, snapshot.passed);
      },
    });
  }

  /** Gateway „Sind alle zufrieden?“ = Nein (A8): neue Runde mit neuem Abstimmungsende. */
  async reopenVote(actor: RequestActor, tripId: string, voteEndsAtIso: string): Promise<void> {
    await this.#authorize(actor, tripId, 'vote.reopen');
    const now = this.#clock();
    const voteEndsAt = new Date(voteEndsAtIso);
    if (voteEndsAt.getTime() <= now.getTime()) {
      throw new InputError([{ path: 'voteEndsAt', message: 'voteEndPast' }]);
    }
    const earliest = await this.#db.dateProposal.findFirst({
      where: { tripId },
      orderBy: { startDate: 'asc' },
    });
    if (earliest && toIso(earliest.startDate) <= todayIso(voteEndsAt)) {
      throw new InputError([{ path: 'voteEndsAt', message: 'beforeVoteEnd' }]);
    }

    await this.#runner.trigger(tripId, planningTasks(), {
      decisions: { alleZufrieden: false, angebotGewaehlt: false },
      inTransaction: async (tx) => {
        await tx.trip.update({ where: { id: tripId }, data: { voteEndsAt } });
        await appendAudit(tx, {
          tripId,
          actor: actorRef(actor),
          actorRole: 'ORGANIZER',
          action: 'vote.reopened',
          entityType: 'Trip',
          entityId: tripId,
          details: { voteEndsAt: voteEndsAt.toISOString() },
        });
      },
    });
  }

  async #authorize(actor: RequestActor, tripId: string, action: TripAction): Promise<LoadedTrip> {
    const trip = await this.#authorizeVisible(actor, tripId);
    assertAllowed(this.#decide(action, actor, trip));
    return trip;
  }

  /** Lädt die Fakten; fremde oder unbekannte Reisen sind für Kund:innen gleichermaßen „nicht gefunden“. */
  async #authorizeVisible(actor: RequestActor, tripId: string): Promise<LoadedTrip> {
    const trip = await this.#db.trip.findUnique({
      where: { id: tripId },
      select: {
        id: true,
        status: true,
        voteEndsAt: true,
        participations: actor.travelerId
          ? { where: { travelerId: actor.travelerId }, select: { id: true, role: true } }
          : { where: { id: { in: [] } }, select: { id: true, role: true } },
      },
    });
    if (!trip) throw new HttpError(404, 'Reise nicht gefunden');
    const mine = trip.participations[0];
    const loaded: LoadedTrip = {
      id: trip.id,
      status: trip.status,
      voteEndsAt: trip.voteEndsAt,
      myRole: mine?.role ?? null,
      myParticipationId: mine?.id ?? null,
    };
    assertAllowed(this.#decide('trip.read', actor, loaded));
    return loaded;
  }

  #decide(
    action: TripAction,
    actor: RequestActor,
    trip: LoadedTrip,
    extra: Omit<ActionContext, 'now'> = {},
  ): Decision {
    return decideTrip(action, actor, toFacts(trip), { now: this.#clock(), ...extra });
  }

  async #findProposal(tripId: string, proposalId: string) {
    const proposal = await this.#db.dateProposal.findFirst({ where: { id: proposalId, tripId } });
    if (!proposal) throw new HttpError(404, 'Terminvorschlag nicht gefunden');
    return proposal;
  }
}

function toFacts(trip: LoadedTrip): TripFacts {
  return { status: trip.status, voteEndsAt: trip.voteEndsAt, myRole: trip.myRole };
}

function actorRef(actor: RequestActor) {
  return { accountId: actor.accountId, displayName: actor.displayName };
}

function planningTasks() {
  return PLANNING_TASK_IDS.map((elementId) => ({ kind: 'task' as const, elementId }));
}

const DENIAL_STATUS = { NOT_FOUND: 404, FORBIDDEN: 403, INVALID_STATE: 409 } as const;
const DENIAL_MESSAGE = {
  NOT_FOUND: 'Reise nicht gefunden',
  FORBIDDEN: 'Keine Berechtigung',
  INVALID_STATE: 'Das ist in diesem Status nicht möglich',
} as const;

function assertAllowed(decision: Decision): void {
  if (!decision.allowed) throw new HttpError(DENIAL_STATUS[decision.reason], DENIAL_MESSAGE[decision.reason]);
}

/**
 * Meilensteine aus der Engine setzen den Reisestatus – ausschließlich über den Statusautomaten der Domäne.
 * Die Bedingung auf den alten Status schützt vor gleichzeitigen Änderungen.
 */
async function applyMilestones(tx: Tx, tripId: string, from: TripStatus, passed: readonly string[]) {
  let status = from;
  for (const elementId of passed) {
    const target = TRIP_STATUS_MILESTONE[elementId];
    if (!target) continue;
    const next = tripStatusMachine.transition(status, target);
    const { count } = await tx.trip.updateMany({ where: { id: tripId, status }, data: { status: next } });
    if (count === 0) throw new ProcessConflictError();
    await appendAudit(tx, {
      tripId,
      actor: { accountId: null, displayName: 'Plattform' },
      actorRole: 'PLATFORM',
      action: 'trip.statusChanged',
      entityType: 'Trip',
      entityId: tripId,
      details: { from: status, to: next, milestone: elementId },
    });
    status = next;
  }
}
