import type { FastifyBaseLogger } from 'fastify';
import { Client } from 'pg';
import { z } from 'zod';
import type { RealtimeHub } from './realtime-hub.ts';
import { TRIP_CHANGED_CHANNEL } from './trip-changes.ts';

const RECONNECT_MS = 2_000;
const ChangeSchema = z.object({
  tripId: z.string(),
  internal: z.boolean(),
  formerTravelerIds: z.array(z.string()).optional(),
});

/**
 * Lauscht mit einer eigenen Verbindung auf NOTIFY und reicht Änderungen an den Hub weiter. Bricht die Verbindung ab,
 * wird sie neu aufgebaut; danach laden alle Ansichten einmal neu. LISTEN braucht eine direkte Verbindung – hinter
 * einem Transaktions-Pooler (Neon „-pooler“) kommen keine Meldungen an.
 */
export async function startChangeListener(
  databaseUrl: string,
  hub: RealtimeHub,
  log: Pick<FastifyBaseLogger, 'error'>,
): Promise<() => Promise<void>> {
  let client: Client | null = null;
  let retry: NodeJS.Timeout | null = null;
  let stopped = false;

  const connect = async (): Promise<void> => {
    const next = new Client({ connectionString: databaseUrl, keepAlive: true });
    let lost = false;
    const reconnect = (error?: Error) => {
      if (lost || stopped) return;
      lost = true;
      client = null;
      log.error({ reason: error?.message }, 'Echtzeit-Verbindung zur Datenbank unterbrochen');
      next.end().catch(() => undefined);
      retry = setTimeout(() => void connect().then(() => client && hub.resync()), RECONNECT_MS);
    };
    next.on('error', reconnect);
    next.on('end', () => reconnect());
    next.on('notification', ({ payload }) => {
      void (async () => {
        try {
          await hub.publish(toChange(payload));
        } catch (error) {
          log.error({ err: error }, 'Echtzeit-Meldung konnte nicht verteilt werden');
        }
      })();
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${TRIP_CHANGED_CHANNEL}`);
      if (stopped) await next.end();
      else if (!lost) client = next;
    } catch (error) {
      reconnect(error as Error);
    }
  };

  await connect();
  return async () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    await client?.end();
  };
}

function toChange(payload: string | undefined) {
  const { formerTravelerIds, ...change } = ChangeSchema.parse(JSON.parse(payload ?? ''));
  return { ...change, ...(formerTravelerIds && { formerTravelerIds }) };
}
