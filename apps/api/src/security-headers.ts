import type { FastifyInstance } from 'fastify';

const ONE_YEAR_SECONDS = 31_536_000;

/** Schutz im Browser, wichtig für den öffentlichen Betrieb */
export function registerSecurityHeaders(app: FastifyInstance, options: { https: boolean }): void {
  app.addHook('onRequest', async (_request, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      // Zahlungslinks stehen in der Adresse und dürfen andere Seiten nicht erreichen.
      'referrer-policy': 'same-origin',
      // Die Vorführ-App gehört nicht in Suchmaschinen.
      'x-robots-tag': 'noindex, nofollow',
      ...(options.https && { 'strict-transport-security': `max-age=${ONE_YEAR_SECONDS}` }),
    });
  });
}
