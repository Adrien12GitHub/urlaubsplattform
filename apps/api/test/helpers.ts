import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createDb, type Db } from '../src/db.ts';
import { loadProcessModel, type ProcessModel } from '../src/process/process-model.ts';
import { MemoryMailer } from '../src/notifications/mailer.ts';
import { createOutboxHandlers } from '../src/outbox/handlers.ts';
import { OutboxWorker } from '../src/outbox/outbox.ts';
import { MockPaymentProvider } from '../src/payments/mock-payment-provider.ts';
import { BookingAgent } from '../src/agent/booking-agent.ts';
import { CaseService } from '../src/cases/case-service.ts';
import { openCaseOnFinalFailure } from '../src/cases/case-records.ts';
import type { MockPartnerGateway, PartnerGateway } from '../src/partners/partner-gateway.ts';
import type { RealtimeHub } from '../src/realtime/realtime-hub.ts';
import { createProcessRunner } from '../src/process/create-runner.ts';
import type { ProcessRunner } from '../src/process/process-runner.ts';

export const TEST_SECRET = 'test-secret-mindestens-16-zeichen';
export const TEST_WEBHOOK_SECRET = 'test-webhook-secret-mindestens-16';
export const TEST_PUBLIC_URL = 'http://localhost:5173';

export function testDb(): Db {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) throw new Error('TEST_DATABASE_URL fehlt');
  return createDb(url);
}

let model: Promise<ProcessModel> | undefined;

export interface TestAppOptions {
  secureCookies?: boolean;
  clock?: () => Date;
  webDistDir?: string;
  partners?: PartnerGateway;
  paymentProvider?: MockPaymentProvider;
  realtime?: RealtimeHub;
  demoMode?: boolean;
}

export async function testApp(db: Db, options: TestAppOptions = {}): Promise<FastifyInstance> {
  model ??= loadProcessModel();
  const processRunner = await testRunner(db);
  return buildApp({
    db,
    sessionSecret: TEST_SECRET,
    secureCookies: options.secureCookies ?? false,
    processRunner,
    webDistDir: options.webDistDir,
    paymentProvider: options.paymentProvider ?? testPaymentProvider(db),
    webhookSecret: TEST_WEBHOOK_SECRET,
    publicUrl: TEST_PUBLIC_URL,
    demoMode: options.demoMode ?? false,
    ...(options.realtime && { realtime: options.realtime }),
    ...(options.partners && { partners: options.partners }),
    ...(options.clock && { clock: options.clock }),
  });
}

/** Meldet eine Persona an und liefert das Cookie für Folgeanfragen. */
export async function loginAs(app: FastifyInstance, login: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login } });
  if (res.statusCode !== 200) throw new Error(`Login ${login} fehlgeschlagen: ${res.statusCode}`);
  const cookie = res.cookies[0];
  if (!cookie) throw new Error('Kein Cookie gesetzt');
  return `${cookie.name}=${cookie.value}`;
}

export async function testRunner(db: Db): Promise<ProcessRunner> {
  model ??= loadProcessModel();
  return createProcessRunner(db, await model);
}

export function testPaymentProvider(db: Db, clock?: () => Date): MockPaymentProvider {
  return new MockPaymentProvider({ db, publicUrl: TEST_PUBLIC_URL, ...(clock && { clock }) });
}

/** Outbox-Worker wie im Server, mit steuerbaren Partnern, Zahlungsdienst, Postfach und Uhr */
export function testOutboxWorker(
  db: Db,
  partners: MockPartnerGateway,
  options: { clock?: () => Date; payments?: MockPaymentProvider; mailer?: MemoryMailer } = {},
): OutboxWorker {
  const handlers = createOutboxHandlers({
    db,
    partners,
    payments: options.payments ?? testPaymentProvider(db),
    mailer: options.mailer ?? new MemoryMailer(),
    publicUrl: TEST_PUBLIC_URL,
  });
  return new OutboxWorker({
    db,
    handlers,
    onFinalFailure: openCaseOnFinalFailure,
    ...(options.clock && { clock: options.clock }),
  });
}

/** Buchungs-Agent wie im Server, mit steuerbarer Uhr */
export async function testAgent(db: Db, clock?: () => Date): Promise<BookingAgent> {
  const runner = await testRunner(db);
  const cases = new CaseService({
    db,
    runner,
    provider: testPaymentProvider(db),
    publicUrl: TEST_PUBLIC_URL,
    ...(clock && { clock }),
  });
  return new BookingAgent({ db, runner, cases, ...(clock && { clock }) });
}
