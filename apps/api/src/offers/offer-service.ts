import { BUDGET_MAX_CENTS, nightsBetween, priceGuaranteedUntil, suggestedBudgetCents } from '@urlaub/domain';
import { appendAudit } from '../audit/audit-log.ts';
import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError, InputError } from '../http-error.ts';
import { quoteOffers } from '../partners/catalog.ts';
import type { PartnerGateway } from '../partners/partner-gateway.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { actorRef, TripAccess } from '../trips/trip-access.ts';
import { toOfferView, type OfferView } from './offer-view.ts';

const COMPARE_OFFERS = { kind: 'task', elementId: 'Task_5_AngeboteVergleichen' } as const;
const toIso = (date: Date) => date.toISOString().slice(0, 10);

export interface OfferList {
  offers: OfferView[];
  /** Nur gesetzt, wenn kein gültiges Angebot ins Budget passt (Maske 2: „Budget auf 140 € erhöhen“) */
  suggestedBudgetCents: number | null;
}

/**
 * Aufgabe 5 „Angebote vergleichen“ und Gateway „Preislich in Ordnung?“ (A9):
 * Ja = Angebot wählen → die Engine läuft weiter zu den Buchungen; Nein = Budget erhöhen → zurück zu Aufgabe 5.
 */
export class OfferService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #partners: PartnerGateway;
  readonly #clock: () => Date;
  readonly #access: TripAccess;

  constructor(options: { db: Db; runner: ProcessRunner; partners: PartnerGateway; clock?: () => Date }) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#partners = options.partners;
    this.#clock = options.clock ?? (() => new Date());
    this.#access = new TripAccess(options.db, this.#clock);
  }

  async list(actor: RequestActor, tripId: string): Promise<OfferList> {
    await this.#access.authorize(actor, tripId, 'offers.read');
    const trip = await this.#db.trip.findUniqueOrThrow({
      where: { id: tripId },
      include: {
        _count: { select: { participations: true } },
        offers: { include: { accommodationPartner: true, trainPartner: true } },
      },
    });
    const context = {
      budgetPerPersonCents: trip.budgetPerPersonCents,
      participantCount: trip._count.participations,
      now: this.#clock(),
    };
    const offers = trip.offers
      .map((offer) => toOfferView(offer, context))
      .sort((a, b) => a.perPersonCents - b.perPersonCents);
    const valid = offers.filter((o) => o.guaranteed && !o.outdated);
    const cheapest = valid[0];
    return {
      offers,
      suggestedBudgetCents:
        cheapest && !valid.some((o) => o.inBudget) ? suggestedBudgetCents(cheapest.perPersonCents) : null,
    };
  }

  /** Holt frische Angebote aus dem Katalog; nicht gewählte alte Angebote werden ersetzt. */
  async refresh(actor: RequestActor, tripId: string): Promise<void> {
    const access = await this.#access.authorize(actor, tripId, 'offers.refresh');
    const trip = await this.#db.trip.findUniqueOrThrow({
      where: { id: tripId },
      include: { _count: { select: { participations: true } } },
    });
    if (!trip.departureDate || !trip.returnDate) throw new HttpError(409, 'Die Reise hat noch keinen Termin');

    const participantCount = trip._count.participations;
    const quotes = quoteOffers({
      destination: trip.destination,
      nights: nightsBetween(toIso(trip.departureDate), toIso(trip.returnDate)),
      participantCount,
    });
    const partners = await this.#db.partner.findMany();
    const partnerId = (name: string) => {
      const partner = partners.find((p) => p.name === name);
      if (!partner) throw new Error(`Partner ${name} fehlt – Seed ausführen`);
      return partner.id;
    };
    const now = this.#clock();

    await this.#db.$transaction(async (tx) => {
      await tx.offer.deleteMany({ where: { tripId, chosenAt: null } });
      await tx.offer.createMany({
        data: quotes.map((quote) => ({
          tripId,
          accommodationPartnerId: partnerId(quote.accommodationPartnerName),
          room: quote.room,
          accommodationPriceCents: quote.accommodationPriceCents,
          trainPartnerId: partnerId(quote.train.partnerName),
          train: quote.train.train,
          departureTime: quote.train.departureTime,
          arrivalTime: quote.train.arrivalTime,
          fromStation: quote.train.fromStation,
          toStation: quote.train.toStation,
          platform: quote.train.platform,
          trainPricePerPersonCents: quote.train.pricePerPersonCents,
          participantCount,
          priceGuaranteedUntil: priceGuaranteedUntil(now),
          createdAt: now,
        })),
      });
      await appendAudit(tx, {
        tripId,
        actor: actorRef(actor),
        actorRole: access.myRole ?? actor.globalRole ?? 'PLATFORM',
        action: 'offers.refreshed',
        entityType: 'Trip',
        entityId: tripId,
        details: { count: quotes.length },
      });
    });
  }

  /** Gateway „Preislich in Ordnung?“ = Ja: Angebot wählen & buchen. */
  async choose(actor: RequestActor, tripId: string, offerId: string): Promise<void> {
    await this.#access.authorize(actor, tripId, 'offer.choose');
    const { offers } = await this.list(actor, tripId);
    const offer = offers.find((o) => o.id === offerId);
    if (!offer) throw new HttpError(404, 'Angebot nicht gefunden');
    if (!offer.guaranteed) throw new HttpError(409, 'Die Preisgarantie ist abgelaufen', 'offerExpired');
    if (offer.outdated) throw new HttpError(409, 'Die Gruppe hat sich geändert', 'offerOutdated');
    if (!offer.inBudget) throw new HttpError(409, 'Das Angebot liegt über dem Budget', 'offerOverBudget');
    const available =
      (await this.#partners.isAvailable(offer.accommodation.name)) &&
      (await this.#partners.isAvailable(offer.trainOperator));
    if (!available) throw new HttpError(409, 'Das Angebot ist ausgebucht', 'offerSoldOut');

    await this.#runner.trigger(tripId, COMPARE_OFFERS, {
      decisions: { alleZufrieden: true, angebotGewaehlt: true },
      inTransaction: async (tx) => {
        // höchstens ein gewähltes Angebot pro Reise (Invariante) – auch bei gleichzeitigen Klicks
        const alreadyChosen = await tx.offer.count({ where: { tripId, chosenAt: { not: null } } });
        if (alreadyChosen > 0) throw new HttpError(409, 'Es ist bereits ein Angebot gewählt');
        await tx.offer.update({ where: { id: offer.id }, data: { chosenAt: this.#clock() } });
        await appendAudit(tx, {
          tripId,
          actor: actorRef(actor),
          actorRole: 'ORGANIZER',
          action: 'offer.chosen',
          entityType: 'Offer',
          entityId: offer.id,
          details: {
            accommodation: offer.accommodation.name,
            train: offer.train,
            totalCents: offer.totalCents,
          },
        });
      },
    });
  }

  /** Gateway „Preislich in Ordnung?“ = Nein: Budget erhöhen, Aufgabe 5 beginnt neu. */
  async raiseBudget(actor: RequestActor, tripId: string, budgetPerPersonCents: number): Promise<void> {
    await this.#access.authorize(actor, tripId, 'budget.raise');
    const trip = await this.#db.trip.findUniqueOrThrow({ where: { id: tripId } });
    if (budgetPerPersonCents <= trip.budgetPerPersonCents) {
      throw new InputError([{ path: 'budgetPerPersonCents', message: 'budgetNotHigher' }]);
    }
    if (budgetPerPersonCents > BUDGET_MAX_CENTS) {
      throw new InputError([{ path: 'budgetPerPersonCents', message: 'budgetRange' }]);
    }

    await this.#runner.trigger(tripId, COMPARE_OFFERS, {
      decisions: { alleZufrieden: true, angebotGewaehlt: false },
      inTransaction: async (tx) => {
        const { count } = await tx.trip.updateMany({
          where: { id: tripId, budgetPerPersonCents: trip.budgetPerPersonCents },
          data: { budgetPerPersonCents },
        });
        if (count === 0) throw new HttpError(409, 'Das Budget wurde zwischenzeitlich geändert');
        await appendAudit(tx, {
          tripId,
          actor: actorRef(actor),
          actorRole: 'ORGANIZER',
          action: 'budget.raised',
          entityType: 'Trip',
          entityId: tripId,
          details: { fromCents: trip.budgetPerPersonCents, toCents: budgetPerPersonCents },
        });
      },
    });
  }
}
