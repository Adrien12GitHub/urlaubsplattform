import { ApiError } from './api-error.ts';

/** Wartezeiten vor der zweiten und dritten Übertragung */
const RETRY_DELAYS_MS = [500, 1_500];

const inFlight = new Map<string, Promise<unknown>>();

/** Zufälliger Schlüssel; `crypto.randomUUID` gibt es nur über https, beim Test im lokalen Netz fehlt es. */
function newIdempotencyKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Kam die Antwort nicht an, weiß niemand, ob das Kommando lief – mit demselben Schlüssel ist Wiederholen sicher. */
const isRetryable = (error: unknown) =>
  error instanceof TypeError || (error instanceof ApiError && error.code === 'requestInProgress');

/**
 * Schickt ein schreibendes Kommando genau einmal ab, auch bei Doppelklick oder wackeligem Netz: Läuft dasselbe
 * Kommando schon, gibt es dessen Ergebnis zurück; bei Netzfehlern folgt eine Wiederholung mit demselben
 * `Idempotency-Key`, die der Server nicht noch einmal ausführt.
 */
export function sendOnce<T>(
  signature: string,
  transmit: (idempotencyKey: string) => Promise<T>,
  delaysMs: readonly number[] = RETRY_DELAYS_MS,
): Promise<T> {
  const running = inFlight.get(signature);
  if (running) return running as Promise<T>;

  const attempt = async () => {
    const key = newIdempotencyKey();
    for (const delay of delaysMs) {
      try {
        return await transmit(key);
      } catch (error) {
        if (!isRetryable(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    return transmit(key);
  };
  const sent = attempt().finally(() => inFlight.delete(signature));
  inFlight.set(signature, sent);
  return sent;
}
