import type { FastifyPluginAsync } from 'fastify';
import { paymentWebhookSchema } from './payment-provider.ts';
import type { PaymentService } from './payment-service.ts';
import { SIGNATURE_HEADER, verifyWebhook } from './webhook-signature.ts';
import { WEBHOOK_PATH } from './mock-payment-routes.ts';

/**
 * Webhook des Zahlungsdienstes. Ohne Sitzung – berechtigt ist nur, wer das geteilte Geheimnis kennt (HMAC über den
 * Rohtext). Unsigniert oder falsch signiert → 401. Antwortet auch bei Wiederholungen 200, damit der Dienst aufhört.
 */
export const paymentRoutes: FastifyPluginAsync<{ payments: PaymentService; webhookSecret: string }> = async (
  app,
  { payments, webhookSecret },
) => {
  // Eigener Parser nur in diesem Plugin: Die Signatur gilt für den Rohtext, nicht für neu serialisiertes JSON.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string', bodyLimit: 16_384 },
    (_request, body, done) => done(null, body),
  );

  app.post(WEBHOOK_PATH, async (request, reply) => {
    const raw = typeof request.body === 'string' ? request.body : '';
    const signature = request.headers[SIGNATURE_HEADER];
    if (!verifyWebhook(raw, typeof signature === 'string' ? signature : undefined, webhookSecret)) {
      return reply.status(401).send({ error: 'Signatur ungültig' });
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return reply.status(400).send({ error: 'Ungültige Eingabe' });
    }
    const event = paymentWebhookSchema.parse(json);
    const outcome = await payments.handleWebhook(event, request.log);
    request.log.info({ event: event.id, outcome }, 'Zahlungs-Webhook verarbeitet');
    return { outcome };
  });
};
