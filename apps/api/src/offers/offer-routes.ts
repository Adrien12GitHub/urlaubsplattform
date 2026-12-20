import { raiseBudgetSchema } from '@urlaub/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { OfferService } from './offer-service.ts';

const TripParams = z.object({ tripId: z.uuid() });
const OfferParams = TripParams.extend({ offerId: z.uuid() });

function parseParams<T extends z.ZodType>(schema: T, params: unknown): z.infer<T> {
  const result = schema.safeParse(params);
  if (!result.success) throw new HttpError(404, 'Nicht gefunden');
  return result.data;
}

/** Maske 2 „Angebote vergleichen“ (Scheibe 3). */
export async function offerRoutes(app: FastifyInstance, opts: { db: Db; offers: OfferService }) {
  const { db, offers } = opts;

  app.get('/api/trips/:tripId/offers', async (request) => {
    const { tripId } = parseParams(TripParams, request.params);
    return offers.list(await requireActor(db, request), tripId);
  });

  app.post('/api/trips/:tripId/offers/refresh', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    await offers.refresh(await requireActor(db, request), tripId);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/offers/:offerId/choose', async (request, reply) => {
    const { tripId, offerId } = parseParams(OfferParams, request.params);
    await offers.choose(await requireActor(db, request), tripId, offerId);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/budget', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await requireActor(db, request);
    await offers.raiseBudget(actor, tripId, raiseBudgetSchema.parse(request.body).budgetPerPersonCents);
    return reply.status(204).send();
  });
}
