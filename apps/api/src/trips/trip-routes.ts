import {
  addActivitySchema,
  addParticipantSchema,
  addProposalSchema,
  closeVoteSchema,
  reopenVoteSchema,
} from '@urlaub/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireActor } from '../auth/actor.ts';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { TripService } from './trip-service.ts';

const TripParams = z.object({ tripId: z.uuid() });
const ProposalParams = TripParams.extend({ proposalId: z.uuid() });
const ParticipantParams = TripParams.extend({ participationId: z.uuid() });

/** Ungültige IDs sind für Außenstehende nicht von unbekannten zu unterscheiden → 404. */
function parseParams<T extends z.ZodType>(schema: T, params: unknown): z.infer<T> {
  const result = schema.safeParse(params);
  if (!result.success) throw new HttpError(404, 'Nicht gefunden');
  return result.data;
}

/** Kundenansicht: Reise, Teilnahme, Terminabstimmung (Scheibe 2). */
export async function tripRoutes(app: FastifyInstance, opts: { db: Db; trips: TripService }) {
  const { db, trips } = opts;
  const actorOf = (request: Parameters<typeof requireActor>[1]) => requireActor(db, request);

  app.get('/api/trips', async (request) => ({ trips: await trips.listMine(await actorOf(request)) }));

  app.post('/api/trips', async (request, reply) => {
    const id = await trips.create(await actorOf(request), request.body);
    return reply.status(201).send({ id });
  });

  app.get('/api/trips/:tripId', async (request) => {
    const { tripId } = parseParams(TripParams, request.params);
    return { trip: await trips.detail(await actorOf(request), tripId) };
  });

  app.delete('/api/trips/:tripId', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    await trips.delete(await actorOf(request), tripId);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/participants', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await actorOf(request);
    await trips.invite(actor, tripId, addParticipantSchema.parse(request.body));
    return reply.status(201).send({ ok: true });
  });

  app.delete('/api/trips/:tripId/participants/:participationId', async (request, reply) => {
    const { tripId, participationId } = parseParams(ParticipantParams, request.params);
    await trips.removeParticipant(await actorOf(request), tripId, participationId);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/proposals', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await actorOf(request);
    await trips.addProposal(actor, tripId, addProposalSchema.parse(request.body));
    return reply.status(201).send({ ok: true });
  });

  app.delete('/api/trips/:tripId/proposals/:proposalId', async (request, reply) => {
    const { tripId, proposalId } = parseParams(ProposalParams, request.params);
    await trips.deleteProposal(await actorOf(request), tripId, proposalId);
    return reply.status(204).send();
  });

  app.put('/api/trips/:tripId/proposals/:proposalId/vote', async (request, reply) => {
    const { tripId, proposalId } = parseParams(ProposalParams, request.params);
    await trips.setVote(await actorOf(request), tripId, proposalId, true);
    return reply.status(204).send();
  });

  app.delete('/api/trips/:tripId/proposals/:proposalId/vote', async (request, reply) => {
    const { tripId, proposalId } = parseParams(ProposalParams, request.params);
    await trips.setVote(await actorOf(request), tripId, proposalId, false);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/activities', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await actorOf(request);
    await trips.addActivity(actor, tripId, addActivitySchema.parse(request.body).text);
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/trips/:tripId/vote/close', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await actorOf(request);
    await trips.closeVote(actor, tripId, closeVoteSchema.parse(request.body).proposalId);
    return reply.status(204).send();
  });

  app.post('/api/trips/:tripId/vote/reopen', async (request, reply) => {
    const { tripId } = parseParams(TripParams, request.params);
    const actor = await actorOf(request);
    await trips.reopenVote(actor, tripId, reopenVoteSchema.parse(request.body).voteEndsAt);
    return reply.status(204).send();
  });
}
