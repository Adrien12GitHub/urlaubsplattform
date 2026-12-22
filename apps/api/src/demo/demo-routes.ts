import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../http-error.ts';
import { dispatchWebhooks } from '../payments/mock-payment-routes.ts';
import type { DemoService } from './demo-service.ts';

const TripParams = z.object({ tripId: z.uuid() });

/**
 * Ohne Anmeldung, wie die Persona-Auswahl selbst: Im Demo-Modus darf ohnehin jede:r jede Persona spielen.
 * Ohne DEMO_MODE gibt es nur die Auskunft „aus“, alle anderen Adressen antworten mit 404.
 */
export async function demoRoutes(
  app: FastifyInstance,
  opts: { demo: DemoService; demoMode: boolean; webhookSecret: string },
) {
  const { demo, demoMode, webhookSecret } = opts;
  app.get('/api/demo', async () => ({ enabled: demoMode }));
  if (!demoMode) return;

  app.post('/api/demo/tour', async (_request, reply) =>
    reply.status(201).send({ tripId: await demo.startTour() }),
  );

  app.post('/api/demo/tour/:tripId/group-payments', async (request) => {
    const params = TripParams.safeParse(request.params);
    if (!params.success) throw new HttpError(404, 'Nicht gefunden');
    const open = await demo.payGroupShares(params.data.tripId, (result) =>
      dispatchWebhooks(app, result, webhookSecret, request.log),
    );
    return { open };
  });

  app.post('/api/demo/reset', async (request, reply) => {
    await demo.reset();
    request.log.info('Demo zurückgesetzt');
    return reply.status(204).send();
  });
}
