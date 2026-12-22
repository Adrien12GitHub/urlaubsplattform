import path from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';
import { loadProcessModel } from './process/process-model.ts';
import { createMailer } from './notifications/mailer.ts';
import { createOutboxHandlers } from './outbox/handlers.ts';
import { OutboxWorker, startOutboxWorker } from './outbox/outbox.ts';
import { MockPaymentProvider, parsePaymentFaults } from './payments/mock-payment-provider.ts';
import { webhookSecretOrRandom } from './payments/webhook-signature.ts';
import { MockPartnerGateway, parsePartnerFaults } from './partners/partner-gateway.ts';
import { createProcessRunner } from './process/create-runner.ts';
import { startPeriodicJob, startTimerJob } from './process/timer-job.ts';
import { BookingAgent, startBookingAgent } from './agent/booking-agent.ts';
import { CaseService } from './cases/case-service.ts';
import { openCaseOnFinalFailure } from './cases/case-records.ts';
import { openCaseOnDeadline } from './cases/deadline.ts';
import { deleteExpiredIdempotencyRecords } from './idempotency/idempotency.ts';
import { closeDueDepartures } from './meeting-point/departure.ts';
import { startChangeListener } from './realtime/change-listener.ts';
import { RealtimeHub } from './realtime/realtime-hub.ts';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
// Fehlerhaftes BPMN soll den Start verhindern, nicht erst die erste Reise.
const processRunner = createProcessRunner(db, await loadProcessModel());
const partners = new MockPartnerGateway({ faults: parsePartnerFaults(config.MOCK_PARTNER_FAULTS) });
const paymentProvider = new MockPaymentProvider({
  db,
  publicUrl: config.PUBLIC_URL,
  faults: parsePaymentFaults(config.MOCK_PAYMENT_FAULTS),
});
const webhookSecret = webhookSecretOrRandom(config.PAYMENT_WEBHOOK_SECRET);

const realtime = new RealtimeHub(db);

const app = await buildApp({
  db,
  sessionSecret: config.SESSION_SECRET,
  secureCookies: config.NODE_ENV === 'production',
  webDistDir: config.WEB_DIST_DIR ?? path.resolve(import.meta.dirname, '../../web/dist'),
  logger: true,
  processRunner,
  partners,
  paymentProvider,
  webhookSecret,
  publicUrl: config.PUBLIC_URL,
  realtime,
  demoMode: config.DEMO_MODE,
});

const stopChangeListener = await startChangeListener(
  config.DATABASE_DIRECT_URL ?? config.DATABASE_URL,
  realtime,
  app.log,
);
const stopTimerJob = startTimerJob(processRunner, app.log, undefined, openCaseOnDeadline);
const stopDepartures = startPeriodicJob(
  'Abfahrten',
  async () => {
    const closed = await closeDueDepartures({ db, runner: processRunner, now: new Date() });
    if (closed.length > 0) app.log.info({ count: closed.length }, 'Reisen abgefahren');
  },
  app.log,
);
const stopCleanup = startPeriodicJob(
  'Idempotenz-Einträge aufräumen',
  async () => void (await deleteExpiredIdempotencyRecords(db, new Date())),
  app.log,
  60 * 60_000,
);
const stopOutboxWorker = startOutboxWorker(
  new OutboxWorker({
    db,
    handlers: createOutboxHandlers({
      db,
      partners,
      payments: paymentProvider,
      mailer: createMailer(config.SMTP_URL),
      publicUrl: config.PUBLIC_URL,
    }),
    onFinalFailure: openCaseOnFinalFailure,
  }),
  app.log,
);

const stopAgent = startBookingAgent(
  new BookingAgent({
    db,
    runner: processRunner,
    cases: new CaseService({
      db,
      runner: processRunner,
      provider: paymentProvider,
      publicUrl: config.PUBLIC_URL,
    }),
  }),
  app.log,
);

const shutdown = async () => {
  stopAgent();
  stopTimerJob();
  stopDepartures();
  stopCleanup();
  stopOutboxWorker();
  await app.close();
  await stopChangeListener();
  await db.$disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
