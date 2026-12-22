import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { MockPaymentProvider, MockPaymentResult } from '../payments/mock-payment-provider.ts';
import type { ProcessRunner } from '../process/process-runner.ts';
import { seedAll } from '../seed/seed-all.ts';
import { createWeekendHamburg } from '../seed/weekend-hamburg.ts';

export const TOUR_TRIP_TITLE = 'Weekend Hamburg · Demo';
const TOUR_KEEP_MS = 24 * 60 * 60_000;
/** Ihre Anteile bezahlt in der Tour die Regie; Lena und Sofía zahlen sichtbar selbst. */
const BACKGROUND_PAYERS = ['jonas', 'mia', 'paul'];

interface DemoServiceOptions {
  db: Db;
  runner: ProcessRunner;
  provider: MockPaymentProvider;
  clock?: () => Date;
}

/** Hilfen für die Vorführung – nur mit DEMO_MODE erreichbar (A49, A50) */
export class DemoService {
  readonly #db: Db;
  readonly #runner: ProcessRunner;
  readonly #provider: MockPaymentProvider;
  readonly #clock: () => Date;
  #running: Promise<void> | null = null;

  constructor(options: DemoServiceOptions) {
    this.#db = options.db;
    this.#runner = options.runner;
    this.#provider = options.provider;
    this.#clock = options.clock ?? (() => new Date());
  }

  /** Jeder Durchlauf bekommt eine eigene Reise: Mehrere Besucher:innen stören sich nicht. */
  async startTour(): Promise<string> {
    await this.#running; // nicht mitten in ein Zurücksetzen hinein
    const now = this.#clock();
    await this.#deleteTrips({ lt: new Date(now.getTime() - TOUR_KEEP_MS) });
    const id = await createWeekendHamburg(this.#db, this.#runner, TOUR_TRIP_TITLE, now);
    await this.#db.trip.update({ where: { id }, data: { tourStartedAt: now } });
    return id;
  }

  /**
   * Jonas, Mia und Paul bezahlen über ihre echten Zahlungslinks. Ein zweiter Aufruf ändert nichts.
   * @returns wie viele dieser Anteile noch offen sind (Link noch nicht erzeugt oder Webhook noch unterwegs)
   */
  async payGroupShares(
    tripId: string,
    deliver: (result: MockPaymentResult) => Promise<void>,
  ): Promise<number> {
    const trip = await this.#db.trip.findUnique({ where: { id: tripId }, select: { tourStartedAt: true } });
    if (!trip?.tourStartedAt) throw new HttpError(404, 'Nicht gefunden');
    const open = {
      tripId,
      status: 'OPEN' as const,
      traveler: { account: { login: { in: BACKGROUND_PAYERS } } },
    };
    const payments = await this.#db.payment.findMany({ where: open });
    for (const { providerLinkId } of payments) {
      if (!providerLinkId) continue;
      try {
        await deliver(await this.#provider.pay(providerLinkId, 'PAYPAL'));
      } catch (error) {
        // Link schon benutzt: Das Ergebnis meldet der Webhook.
        if (!(error instanceof HttpError && error.code === 'paymentLinkUsed')) throw error;
      }
    }
    return this.#db.payment.count({ where: open });
  }

  /** Alles wieder wie am Anfang. Wer währenddessen noch einmal drückt, wartet auf denselben Lauf. */
  reset(): Promise<void> {
    this.#running ??= this.#reset().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #reset(): Promise<void> {
    const db = this.#db;
    // Benutzerkonten und ihre Reisenden bleiben, damit niemand abgemeldet wird; alles Übrige hängt an der Reise.
    await db.$transaction([
      db.processInstance.deleteMany(),
      db.trip.deleteMany(),
      db.outboxMessage.deleteMany(),
      db.auditLogEntry.deleteMany(),
      db.mockPaymentLink.deleteMany(),
      db.idempotencyRecord.deleteMany(),
      db.traveler.deleteMany({ where: { account: null } }),
      db.$executeRaw`ALTER SEQUENCE "trip_number_seq" RESTART WITH 2041`,
      db.$executeRaw`ALTER SEQUENCE "support_case_number_seq" RESTART WITH 7001`,
    ]);
    await seedAll(db, this.#runner, this.#clock());
  }

  async #deleteTrips(tourStartedAt: { lt: Date }): Promise<void> {
    const old = await this.#db.trip.findMany({ where: { tourStartedAt }, select: { id: true } });
    const ids = old.map((trip) => trip.id);
    await this.#db.$transaction([
      this.#db.processInstance.deleteMany({ where: { businessKey: { in: ids } } }),
      this.#db.trip.deleteMany({ where: { id: { in: ids } } }),
    ]);
  }
}
