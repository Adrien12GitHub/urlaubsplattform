import fs from 'node:fs';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { authRoutes } from './auth/auth-routes.ts';
import type { Db } from './db.ts';
import { healthRoutes } from './health/health-routes.ts';
import { registerErrorHandler } from './http-error.ts';
import { registerSecurityHeaders } from './security-headers.ts';
import type { ProcessRunner } from './process/process-runner.ts';
import { tripRoutes } from './trips/trip-routes.ts';
import { offerRoutes } from './offers/offer-routes.ts';
import { OfferService } from './offers/offer-service.ts';
import { MockPartnerGateway, type PartnerGateway } from './partners/partner-gateway.ts';
import { TripService } from './trips/trip-service.ts';
import type { MockPaymentProvider } from './payments/mock-payment-provider.ts';
import { mockPaymentRoutes } from './payments/mock-payment-routes.ts';
import { paymentRoutes } from './payments/payment-routes.ts';
import { PaymentService } from './payments/payment-service.ts';
import { caseRoutes } from './cases/case-routes.ts';
import { CaseService } from './cases/case-service.ts';
import { dashboardRoutes } from './dashboard/dashboard-routes.ts';
import { DashboardService } from './dashboard/dashboard-service.ts';
import { demoRoutes } from './demo/demo-routes.ts';
import { DemoService } from './demo/demo-service.ts';
import { registerIdempotency } from './idempotency/idempotency.ts';
import { meetingPointRoutes } from './meeting-point/meeting-point-routes.ts';
import { MeetingPointService } from './meeting-point/meeting-point-service.ts';
import { eventRoutes } from './realtime/event-routes.ts';
import { RealtimeHub } from './realtime/realtime-hub.ts';

export interface AppOptions {
  db: Db;
  sessionSecret: string;
  secureCookies: boolean;
  /** Gebautes Frontend (live). Fehlt es, liefert die API nur /api aus. */
  webDistDir?: string | undefined;
  logger?: boolean;
  processRunner: ProcessRunner;
  /** Unterkunfts- und Bahnpartner; ohne Angabe die Simulation ohne Fehler */
  partners?: PartnerGateway;
  /** Simulierter Zahlungsdienst; seine Schnittstelle (Zahlseite) liefert die App mit aus */
  paymentProvider: MockPaymentProvider;
  /** Geteiltes Geheimnis für den Zahlungs-Webhook */
  webhookSecret: string;
  /** Öffentliche Adresse der Oberfläche (Zahlungslinks) */
  publicUrl: string;
  /** Verteiler für Echtzeit-Ereignisse; ohne Angabe bleiben die Ströme offen, aber still */
  realtime?: RealtimeHub;
  /** Demo-Hilfen: geführte Tour, Zurücksetzen, „Abfahrt simulieren“ (A10, A49, A50) */
  demoMode?: boolean;
  /** Für Tests: feste Uhrzeit */
  clock?: () => Date;
}

/**
 * Request-Logs ohne personenbezogene Daten: keine IP-Adresse, kein Host, keine Query-Parameter.
 */
export function serializeRequestForLog(request: FastifyRequest): { method: string; url: string } {
  return { method: request.method, url: request.url.split('?')[0] ?? '' };
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ? { serializers: { req: serializeRequestForLog } } : false,
    // Proxy des Hosters (Render) setzt X-Forwarded-*; nötig für korrekte Protokoll-Erkennung.
    trustProxy: true,
  });

  registerErrorHandler(app);
  registerSecurityHeaders(app, { https: options.secureCookies });
  await app.register(cookie, { secret: options.sessionSecret });
  registerIdempotency(app, { db: options.db, ...(options.clock && { clock: options.clock }) });

  await app.register(healthRoutes, { db: options.db });
  await app.register(authRoutes, { db: options.db, session: { secureCookies: options.secureCookies } });
  const trips = new TripService({
    db: options.db,
    runner: options.processRunner,
    demoMode: options.demoMode ?? false,
    ...(options.clock && { clock: options.clock }),
  });
  await app.register(tripRoutes, { db: options.db, trips });
  const meetingPoints = new MeetingPointService({
    db: options.db,
    runner: options.processRunner,
    ...(options.clock && { clock: options.clock }),
  });
  await app.register(meetingPointRoutes, {
    db: options.db,
    meetingPoints,
    demoMode: options.demoMode ?? false,
  });
  const offers = new OfferService({
    db: options.db,
    runner: options.processRunner,
    partners: options.partners ?? new MockPartnerGateway(),
    ...(options.clock && { clock: options.clock }),
  });
  await app.register(offerRoutes, { db: options.db, offers });
  const payments = new PaymentService({
    db: options.db,
    runner: options.processRunner,
    ...(options.clock && { clock: options.clock }),
  });
  await app.register(paymentRoutes, { payments, webhookSecret: options.webhookSecret });
  const cases = new CaseService({
    db: options.db,
    runner: options.processRunner,
    provider: options.paymentProvider,
    publicUrl: options.publicUrl,
    ...(options.clock && { clock: options.clock }),
  });
  await app.register(caseRoutes, { db: options.db, cases });
  const dashboard = new DashboardService({ db: options.db, ...(options.clock && { clock: options.clock }) });
  await app.register(dashboardRoutes, { db: options.db, dashboard });
  await app.register(eventRoutes, {
    db: options.db,
    hub: options.realtime ?? new RealtimeHub(options.db),
  });
  await app.register(demoRoutes, {
    demo: new DemoService({
      db: options.db,
      runner: options.processRunner,
      provider: options.paymentProvider,
      ...(options.clock && { clock: options.clock }),
    }),
    demoMode: options.demoMode ?? false,
    webhookSecret: options.webhookSecret,
  });
  await app.register(mockPaymentRoutes, {
    provider: options.paymentProvider,
    webhookSecret: options.webhookSecret,
  });

  if (options.webDistDir && fs.existsSync(options.webDistDir)) {
    await app.register(fastifyStatic, { root: options.webDistDir, wildcard: false });
    // Client-seitiges Routing: Seitenaufrufe außerhalb von /api bekommen index.html.
    // Fehlende Dateien (z. B. veraltete JS-Bundles) liefern dagegen 404 statt HTML.
    app.setNotFoundHandler((request, reply) => {
      const isPageRequest = request.method === 'GET' && (request.headers.accept ?? '').includes('text/html');
      if (request.url.startsWith('/api/') || !isPageRequest) {
        return reply.status(404).send({ error: 'Nicht gefunden' });
      }
      return reply.sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'Nicht gefunden' }));
  }

  return app;
}
