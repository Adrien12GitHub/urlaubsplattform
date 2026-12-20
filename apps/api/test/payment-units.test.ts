import { describe, expect, it } from 'vitest';
import { parsePaymentFaults } from '../src/payments/mock-payment-provider.ts';
import { signWebhook, verifyWebhook } from '../src/payments/webhook-signature.ts';

describe('Webhook-Signatur (HMAC-SHA256)', () => {
  const body = '{"id":"evt_1"}';
  const secret = 'geheimnis-mindestens-16';

  it('akzeptiert nur die passende Signatur über den Rohtext', () => {
    const signature = signWebhook(body, secret);
    expect(verifyWebhook(body, signature, secret)).toBe(true);
    expect(verifyWebhook(`${body} `, signature, secret)).toBe(false);
    expect(verifyWebhook(body, signature, 'anderes-geheimnis-123')).toBe(false);
    expect(verifyWebhook(body, undefined, secret)).toBe(false);
    expect(verifyWebhook(body, 'zz', secret)).toBe(false);
  });
});

describe('MOCK_PAYMENT_FAULTS', () => {
  it('liest doppelte und verspätete Webhooks', () => {
    expect(parsePaymentFaults('webhook:duplicate, webhook:delay=5')).toEqual({
      duplicateWebhook: true,
      webhookDelaySeconds: 5,
    });
    expect(parsePaymentFaults(undefined)).toEqual({});
  });

  it('bricht bei unbekannten Einträgen ab', () => {
    expect(() => parsePaymentFaults('webhook:lost')).toThrow(/unbekannter Eintrag/);
  });
});
