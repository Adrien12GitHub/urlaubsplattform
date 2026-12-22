import type { FastifyBaseLogger } from 'fastify';
import type { InTransaction, ProcessRunner } from './process-runner.ts';

const ONE_MINUTE = 60_000;

/** Läuft sofort und danach regelmäßig; ein Fehler beendet den Rhythmus nicht. Gibt eine Funktion zum Beenden zurück. */
export function startPeriodicJob(
  name: string,
  run: () => Promise<void>,
  log: FastifyBaseLogger,
  intervalMs = ONE_MINUTE,
): () => void {
  const tick = async () => {
    try {
      await run();
    } catch (error) {
      log.error({ err: error, job: name }, 'Regelmäßiger Lauf fehlgeschlagen');
    }
  };
  void tick();
  const handle = setInterval(() => void tick(), intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}

/**
 * Setzt Prozesse mit fälligem Timer fort. Der sofortige Lauf beim Start ist wichtig, weil der Free-Server nach
 * Inaktivität schläft.
 */
export function startTimerJob(
  runner: ProcessRunner,
  log: FastifyBaseLogger,
  intervalMs = ONE_MINUTE,
  /** Fachliche Folgen eines gefeuerten Timers, in derselben Transaktion (z. B. Fall bei abgelaufener Frist) */
  onFired?: InTransaction,
): () => void {
  return startPeriodicJob(
    'Prozess-Timer',
    async () => {
      const resumed = await runner.resumeDueTimers(new Date(), onFired);
      if (resumed.length > 0) log.info({ count: resumed.length }, 'Fällige Prozess-Timer fortgesetzt');
    },
    log,
    intervalMs,
  );
}
