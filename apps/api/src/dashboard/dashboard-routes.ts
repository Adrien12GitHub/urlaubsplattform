import { readFile } from 'node:fs/promises';
import { DASHBOARD_RANGES, DASHBOARD_STEPS, DEFAULT_DASHBOARD_RANGE, decideProcess } from '@urlaub/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { DEFAULT_PROCESS_MODEL_PATH } from '../process/process-model.ts';
import { assertAllowed } from '../trips/trip-access.ts';
import type { DashboardService } from './dashboard-service.ts';

/** Unbekannter Zeitraum → Standard, damit alte Lesezeichen weiter funktionieren */
const RangeQuery = z.object({
  days: z.coerce.number().pipe(z.literal(DASHBOARD_RANGES)).catch(DEFAULT_DASHBOARD_RANGE),
});
const StepParams = z.object({ step: z.literal([...DASHBOARD_STEPS]) });
const TripParams = z.object({ tripId: z.uuid() });

export async function dashboardRoutes(app: FastifyInstance, opts: { db: Db; dashboard: DashboardService }) {
  const { db, dashboard } = opts;

  app.get('/api/dashboard', async (request) => {
    const actor = await requireActor(db, request);
    return { dashboard: await dashboard.view(actor, RangeQuery.parse(request.query).days) };
  });

  app.get('/api/dashboard/steps/:step', async (request) => {
    const actor = await requireActor(db, request);
    const params = StepParams.safeParse(request.params);
    if (!params.success) throw new HttpError(404, 'Nicht gefunden');
    return { trips: await dashboard.tripsInStep(actor, params.data.step) };
  });

  app.get('/api/trips/:tripId/process', async (request) => {
    const actor = await requireActor(db, request);
    const params = TripParams.safeParse(request.params);
    if (!params.success) throw new HttpError(404, 'Nicht gefunden');
    return { process: await dashboard.tripProcess(actor, params.data.tripId) };
  });

  /** Das ausgeführte BPMN-Modell für die Anzeige – dieselbe Datei wie in der Engine */
  app.get('/api/process-model', async (request, reply) => {
    assertAllowed(decideProcess('process.read', await requireActor(db, request)));
    return reply
      .type('application/xml; charset=utf-8')
      .send(await readFile(DEFAULT_PROCESS_MODEL_PATH, 'utf8'));
  });
}
