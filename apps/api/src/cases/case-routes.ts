import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { CaseService } from './case-service.ts';

const TripParams = z.object({ tripId: z.uuid() });
const CaseParams = z.object({ caseId: z.uuid() });
const PaymentParams = CaseParams.extend({ paymentId: z.uuid() });
const SuggestionParams = CaseParams.extend({ suggestionId: z.uuid() });
const ApprovalParams = z.object({ approvalId: z.uuid() });
const ListQuery = z.object({
  query: z.string().max(80).optional(),
  status: z.enum(['open', 'all']).optional(),
});

function parseParams<T extends z.ZodType>(schema: T, params: unknown): z.infer<T> {
  const result = schema.safeParse(params);
  if (!result.success) throw new HttpError(404, 'Nicht gefunden');
  return result.data;
}

/** „Problem melden“ (Kund:innen) und Backoffice: Fälle (Maske 4) und Freigaben (Maske 5) */
export async function caseRoutes(app: FastifyInstance, opts: { db: Db; cases: CaseService }) {
  const { db, cases } = opts;
  const actorOf = (request: Parameters<typeof requireActor>[1]) => requireActor(db, request);

  app.post('/api/trips/:tripId/problems', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const result = await cases.report(await actorOf(request), tripId, request.body);
    return reply.status(201).send(result);
  });

  app.get('/api/cases', async (request) => {
    const query = ListQuery.parse(request.query);
    return { cases: await cases.list(await actorOf(request), query) };
  });

  app.get('/api/cases/:caseId', async (request) => {
    const { caseId } = parseParams(CaseParams, request.params);
    return { case: await cases.detail(await actorOf(request), caseId) };
  });

  app.post('/api/cases/:caseId/notes', async (request, reply) => {
    const { caseId } = parseParams(CaseParams, request.params);
    await cases.addNote(await actorOf(request), caseId, request.body);
    return reply.status(204).send();
  });

  app.post('/api/cases/:caseId/resolve', async (request, reply) => {
    const { caseId } = parseParams(CaseParams, request.params);
    await cases.resolve(await actorOf(request), caseId);
    return reply.status(204).send();
  });

  app.post('/api/cases/:caseId/payments/:paymentId/resend', async (request, reply) => {
    const { caseId, paymentId } = parseParams(PaymentParams, request.params);
    await cases.resendLink(await actorOf(request), caseId, paymentId, request.body);
    return reply.status(204).send();
  });

  app.post('/api/cases/:caseId/suggestions/:suggestionId/accept', async (request, reply) => {
    const { caseId, suggestionId } = parseParams(SuggestionParams, request.params);
    await cases.acceptSuggestion(await actorOf(request), caseId, suggestionId);
    return reply.status(204).send();
  });

  app.post('/api/cases/:caseId/approvals', async (request, reply) => {
    const { caseId } = parseParams(CaseParams, request.params);
    const result = await cases.requestApproval(await actorOf(request), caseId, request.body);
    return reply.status(201).send(result);
  });

  app.get('/api/approvals', async (request) => {
    const { status } = ListQuery.parse(request.query);
    return { approvals: await cases.listApprovals(await actorOf(request), status) };
  });

  app.post('/api/approvals/:approvalId/decision', async (request, reply) => {
    const { approvalId } = parseParams(ApprovalParams, request.params);
    await cases.decideApproval(await actorOf(request), approvalId, request.body, request.log);
    return reply.status(204).send();
  });
}
