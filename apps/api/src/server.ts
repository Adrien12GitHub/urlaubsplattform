import path from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';
import { loadProcessModel } from './process/process-model.ts';
import { createBookingHandlers } from './bookings/booking-handlers.ts';
import { OutboxWorker, startOutboxWorker } from './outbox/outbox.ts';
import { MockPartnerGateway, parsePartnerFaults } from './partners/partner-gateway.ts';
import { createProcessRunner } from './process/create-runner.ts';
import { startTimerJob } from './process/timer-job.ts';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
// Fehlerhaftes BPMN soll den Start verhindern, nicht erst die erste Reise.
const processRunner = createProcessRunner(db, await loadProcessModel());
const partners = new MockPartnerGateway({ faults: parsePartnerFaults(config.MOCK_PARTNER_FAULTS) });

const app = await buildApp({
  db,
  sessionSecret: config.SESSION_SECRET,
  secureCookies: config.NODE_ENV === 'production',
  webDistDir: config.WEB_DIST_DIR ?? path.resolve(import.meta.dirname, '../../web/dist'),
  logger: true,
  processRunner,
  partners,
});

const stopTimerJob = startTimerJob(processRunner, app.log);
const stopOutboxWorker = startOutboxWorker(
  new OutboxWorker({ db, handlers: createBookingHandlers({ db, partners }) }),
  app.log,
);

const shutdown = async () => {
  stopTimerJob();
  stopOutboxWorker();
  await app.close();
  await db.$disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
