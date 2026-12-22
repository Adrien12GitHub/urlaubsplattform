import { PAYMENT_METHODS } from '@urlaub/domain';
import type { FastifyBaseLogger, FastifyInstance, FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { TEST_CARDS, type MockPaymentProvider, type MockPaymentResult } from './mock-payment-provider.ts';
import { SIGNATURE_HEADER, signWebhook } from './webhook-signature.ts';

const linkParams = z.object({ linkId: z.string().regex(/^pl_[\w-]{10,40}$/) });
const payBody = z.object({
  method: z.enum(PAYMENT_METHODS),
  testCard: z.enum(Object.keys(TEST_CARDS) as [keyof typeof TEST_CARDS]).optional(),
});

export const WEBHOOK_PATH = '/api/webhooks/payments';

/**
 * Schnittstelle des simulierten Zahlungsdienstes (docs/07-systeme.md). Sie gehört nicht zur App-API: keine Sitzung,
 * kein Zugriff auf Reisedaten – nur der Link selbst berechtigt. Das Ergebnis meldet der Dienst per signiertem Webhook.
 */
export const mockPaymentRoutes: FastifyPluginAsync<{
  provider: MockPaymentProvider;
  webhookSecret: string;
}> = async (app, { provider, webhookSecret }) => {
  app.get('/mock/payments/links/:linkId', async (request, reply) => {
    const params = linkParams.safeParse(request.params);
    if (!params.success) return reply.status(404).send({ error: 'Zahlungslink nicht gefunden' });
    return provider.view(params.data.linkId);
  });

  app.post('/mock/payments/links/:linkId/pay', async (request, reply) => {
    const params = linkParams.safeParse(request.params);
    if (!params.success) return reply.status(404).send({ error: 'Zahlungslink nicht gefunden' });
    const body = payBody.parse(request.body);
    const result = await provider.pay(params.data.linkId, body.method, body.testCard);
    await dispatchWebhooks(app, result, webhookSecret, request.log);
    return { outcome: result.outcome, returnUrl: result.returnUrl };
  });
};

/** Sofort (und abgewartet) oder – bei Fehler „verspätet“ – im Hintergrund nach der Verzögerung. */
export async function dispatchWebhooks(
  app: FastifyInstance,
  result: MockPaymentResult,
  secret: string,
  log: FastifyBaseLogger,
): Promise<void> {
  const send = async () => {
    for (const webhook of result.webhooks) {
      const payload = JSON.stringify(webhook);
      const res = await app.inject({
        method: 'POST',
        url: WEBHOOK_PATH,
        headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signWebhook(payload, secret) },
        payload,
      });
      if (res.statusCode >= 300)
        log.warn({ status: res.statusCode, event: webhook.id }, 'Webhook abgewiesen');
    }
  };
  if (result.delayMs === 0) return send();
  setTimeout(
    () => void send().catch((error: unknown) => log.error({ err: error }, 'Webhook fehlgeschlagen')),
    result.delayMs,
  ).unref();
}
