import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Header, in dem der Zahlungsdienst die Signatur mitschickt (docs/07-systeme.md) */
export const SIGNATURE_HEADER = 'x-signature';

/** HMAC-SHA256 über den unveränderten Rohtext der Anfrage, hexadezimal */
export function signWebhook(rawBody: string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** Vergleicht in konstanter Zeit – verrät nicht, ab welcher Stelle die Signatur falsch ist. */
export function verifyWebhook(rawBody: string, signature: string | undefined, secret: string): boolean {
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const expected = Buffer.from(signWebhook(rawBody, secret), 'hex');
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

/**
 * Lokal ohne konfiguriertes Geheimnis: zufällig pro Serverstart. Das genügt, weil der simulierte Zahlungsdienst im
 * selben Prozess läuft – es steht so kein Standard-Geheimnis im Code.
 */
export function webhookSecretOrRandom(configured: string | undefined): string {
  return configured ?? randomBytes(32).toString('hex');
}
