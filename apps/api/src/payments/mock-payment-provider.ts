import { randomBytes, randomUUID } from 'node:crypto';
import type { PaymentMethod } from '@urlaub/domain';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import type { PaymentLink, PaymentLinkRequest, PaymentProvider, PaymentWebhook } from './payment-provider.ts';

/** Testkarten der Simulation (docs/07-systeme.md): die zweite wird immer abgelehnt. */
export const TEST_CARDS = { success: '4242 4242 4242 4242', decline: '4000 0000 0000 0002' } as const;
export type TestCard = keyof typeof TEST_CARDS;

/** Fehlerinjektion: Webhook doppelt senden, verspätet senden (Sekunden). */
export interface PaymentFaults {
  duplicateWebhook: boolean;
  webhookDelaySeconds: number;
}

export const NO_PAYMENT_FAULTS: Readonly<PaymentFaults> = { duplicateWebhook: false, webhookDelaySeconds: 0 };

export interface MockLinkView {
  amountCents: number;
  description: string;
  language: string;
  open: boolean;
  returnUrl: string;
  methods: PaymentMethod[];
}

export interface MockPaymentResult {
  outcome: 'succeeded' | 'declined';
  returnUrl: string;
  /** Webhooks, die der Dienst an den Händler schickt (bei Fehler „doppelt“ zweimal derselbe) */
  webhooks: PaymentWebhook[];
  delayMs: number;
}

/**
 * Simulierter Zahlungsdienstleister mit eigenem Speicher. Ein Link gilt für genau einen Zahlversuch – nach einer
 * Ablehnung braucht es einen neuen Link (A4). Kartennummern nimmt er nicht entgegen, nur die Wahl der Testkarte.
 */
export class MockPaymentProvider implements PaymentProvider {
  readonly faults: PaymentFaults;
  readonly #db: Db;
  readonly #publicUrl: string;
  readonly #clock: () => Date;

  constructor(options: { db: Db; publicUrl: string; faults?: Partial<PaymentFaults>; clock?: () => Date }) {
    this.#db = options.db;
    this.#publicUrl = options.publicUrl.replace(/\/$/, '');
    this.faults = { ...NO_PAYMENT_FAULTS, ...options.faults };
    this.#clock = options.clock ?? (() => new Date());
  }

  async createLink(request: PaymentLinkRequest): Promise<PaymentLink> {
    // Nicht erratbar: Wer den Link kennt, kann bezahlen – wie bei echten Zahlungslinks.
    const linkId = `pl_${randomBytes(18).toString('base64url')}`;
    await this.#db.mockPaymentLink.create({ data: { id: linkId, ...request } });
    return { linkId, url: `${this.#publicUrl}/pay/${linkId}` };
  }

  async view(linkId: string): Promise<MockLinkView> {
    const link = await this.#find(linkId);
    return {
      amountCents: link.amountCents,
      description: link.description,
      language: link.language,
      open: link.status === 'OPEN',
      returnUrl: link.returnUrl,
      methods: link.methods,
    };
  }

  async cancelLink(linkId: string): Promise<void> {
    await this.#db.mockPaymentLink.updateMany({
      where: { id: linkId, status: 'OPEN' },
      data: { status: 'COMPLETED' },
    });
  }

  async pay(
    linkId: string,
    method: PaymentMethod,
    testCard: TestCard = 'success',
  ): Promise<MockPaymentResult> {
    const link = await this.#find(linkId);
    if (!link.methods.includes(method))
      throw new HttpError(409, 'Diese Zahlart ist hier nicht möglich', 'methodNotAllowed');
    const { count } = await this.#db.mockPaymentLink.updateMany({
      where: { id: linkId, status: 'OPEN' },
      data: { status: 'COMPLETED' },
    });
    if (count === 0) throw new HttpError(409, 'Dieser Zahlungslink ist nicht mehr gültig', 'paymentLinkUsed');

    const declined = method === 'CARD' && (testCard === 'decline' || link.declineCard);
    const webhook: PaymentWebhook = {
      id: `evt_${randomUUID()}`,
      type: declined ? 'payment.failed' : 'payment.succeeded',
      linkId,
      reference: link.reference,
      method,
      occurredAt: this.#clock().toISOString(),
    };
    return {
      outcome: declined ? 'declined' : 'succeeded',
      returnUrl: link.returnUrl,
      webhooks: this.faults.duplicateWebhook ? [webhook, webhook] : [webhook],
      delayMs: this.faults.webhookDelaySeconds * 1000,
    };
  }

  async #find(linkId: string) {
    const link = await this.#db.mockPaymentLink.findUnique({ where: { id: linkId } });
    if (!link) throw new HttpError(404, 'Zahlungslink nicht gefunden');
    return link;
  }
}

/** Liest z. B. MOCK_PAYMENT_FAULTS="webhook:duplicate,webhook:delay=5". */
export function parsePaymentFaults(value: string | undefined): Partial<PaymentFaults> {
  const faults: Partial<PaymentFaults> = {};
  for (const entry of (value ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)) {
    const delay = /^webhook:delay=(\d{1,3})$/.exec(entry);
    if (entry === 'webhook:duplicate') faults.duplicateWebhook = true;
    else if (delay) faults.webhookDelaySeconds = Number(delay[1]);
    else throw new Error(`MOCK_PAYMENT_FAULTS: unbekannter Eintrag „${entry}“`);
  }
  return faults;
}
