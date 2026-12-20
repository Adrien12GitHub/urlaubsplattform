import type { FastifyBaseLogger } from 'fastify';
import type { InTransaction, ProcessRunner } from './process-runner.ts';

const ONE_MINUTE = 60_000;

/**
 * Setzt Prozesse mit fälligem Timer fort. Läuft sofort beim Start – wichtig, weil der Free-Server nach Inaktivität
 * schläft – und danach jede Minute. Gibt eine Funktion zum Beenden zurück.
 */
export function startTimerJob(
  runner: ProcessRunner,
  log: FastifyBaseLogger,
  intervalMs = ONE_MINUTE,
  /** Fachliche Folgen eines gefeuerten Timers, in derselben Transaktion (z. B. Fall bei abgelaufener Frist) */
  onFired?: InTransaction,
): () => void {
  const tick = async () => {
    try {
      const resumed = await runner.resumeDueTimers(new Date(), onFired);
      if (resumed.length > 0) log.info({ count: resumed.length }, 'Fällige Prozess-Timer fortgesetzt');
    } catch (error) {
      log.error({ err: error }, 'Timer-Job fehlgeschlagen');
    }
  };
  void tick();
  const handle = setInterval(() => void tick(), intervalMs);
  handle.unref();
  return () => clearInterval(handle);
}
