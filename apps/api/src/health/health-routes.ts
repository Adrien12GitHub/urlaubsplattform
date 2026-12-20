import type { FastifyInstance } from 'fastify';
import type { Db } from '../db.ts';

/** Health-Check für lokale Prüfung und den Hoster: meldet 503, wenn die Datenbank nicht erreichbar ist. */
export async function healthRoutes(app: FastifyInstance, opts: { db: Db }) {
  app.get('/api/health', async (request, reply) => {
    try {
      await opts.db.$queryRaw`SELECT 1`;
      return { status: 'ok', db: 'ok' };
    } catch (err) {
      request.log.warn({ err }, 'Health-Check: Datenbank nicht erreichbar');
      return reply.status(503).send({ status: 'error', db: 'unreachable' });
    }
  });
}
