import type { RequestActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import type { TripChange } from './trip-changes.ts';

/** tripId = null: Es können Meldungen verloren gegangen sein – alles neu laden */
export type LiveEvent = { tripId: string | null };

interface Subscriber {
  actor: Pick<RequestActor, 'globalRole' | 'travelerId'>;
  send: (event: LiveEvent) => void;
}

/** Verteilt Änderungen an offene Verbindungen – gefiltert wie die Rechte-Matrix: Kund:innen nur eigene Reisen. */
export class RealtimeHub {
  readonly #db: Db;
  readonly #subscribers = new Set<Subscriber>();

  constructor(db: Db) {
    this.#db = db;
  }

  subscribe(subscriber: Subscriber): () => void {
    this.#subscribers.add(subscriber);
    return () => this.#subscribers.delete(subscriber);
  }

  async publish(change: TripChange): Promise<void> {
    if (this.#subscribers.size === 0) return;
    const travelerIds = change.internal ? new Set<string>() : await this.#travelersOf(change);
    for (const { actor, send } of [...this.#subscribers]) {
      const isBackoffice = actor.globalRole !== null;
      if (isBackoffice || (actor.travelerId && travelerIds.has(actor.travelerId))) {
        send({ tripId: change.tripId });
      }
    }
  }

  /** Nach einer Unterbrechung: Alle laden neu, weil Meldungen fehlen können. */
  resync(): void {
    for (const { send } of [...this.#subscribers]) send({ tripId: null });
  }

  async #travelersOf(change: TripChange): Promise<Set<string>> {
    const rows = await this.#db.participation.findMany({
      where: { tripId: change.tripId },
      select: { travelerId: true },
    });
    return new Set([...rows.map((r) => r.travelerId), ...(change.formerTravelerIds ?? [])]);
  }
}
