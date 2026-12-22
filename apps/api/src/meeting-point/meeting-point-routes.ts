import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { MeetingPointService } from './meeting-point-service.ts';

const TripParams = z.object({ tripId: z.uuid() });

function tripIdOf(params: unknown): string {
  const result = TripParams.safeParse(params);
  if (!result.success) throw new HttpError(404, 'Nicht gefunden');
  return result.data.tripId;
}

export async function meetingPointRoutes(
  app: FastifyInstance,
  opts: { db: Db; meetingPoints: MeetingPointService; demoMode: boolean },
) {
  const { db, meetingPoints } = opts;

  app.put('/api/trips/:tripId/meeting-point', async (request, reply) => {
    await meetingPoints.set(await requireActor(db, request), tripIdOf(request.params), request.body);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/meeting-point/read', async (request, reply) => {
    await meetingPoints.confirm(await requireActor(db, request), tripIdOf(request.params), request.body);
    return reply.status(204).send();
  });

  // Ohne Demo-Modus gibt es die Adresse nicht (404).
  if (opts.demoMode) {
    app.post('/api/trips/:tripId/departure/simulate', async (request, reply) => {
      await meetingPoints.simulateDeparture(await requireActor(db, request), tripIdOf(request.params));
      return reply.status(204).send();
    });
  }
}
