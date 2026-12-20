import type { Language, PaymentMethod } from '@urlaub/domain';
import { z } from 'zod';

export interface PaymentLinkRequest {
  /** Händler-Referenz = unsere Zahlungs-ID; kommt im Webhook zurück */
  reference: string;
  amountCents: number;
  /** Verwendungszweck, der auf der Zahlseite steht (ohne personenbezogene Daten) */
  description: string;
  language: Language;
  /** Hierhin kehrt die zahlende Person nach dem Bezahlen zurück */
  returnUrl: string;
  /** Testmerkmal der Simulation: Kartenzahlungen dieser Person werden abgelehnt */
  declineCard: boolean;
  /** Erlaubte Zahlarten; ohne Angabe alle (A1). „Andere Zahlart“ schließt die Karte aus. */
  methods?: PaymentMethod[];
}

export interface PaymentLink {
  linkId: string;
  url: string;
}

/** Zahlungsdienstleister: erzeugt Zahlungslinks, das Ergebnis kommt später per Webhook. */
export interface PaymentProvider {
  createLink(request: PaymentLinkRequest): Promise<PaymentLink>;
  /** Alten Link entwerten, wenn ein neuer ihn ersetzt – sonst könnte doppelt bezahlt werden. */
  cancelLink(linkId: string): Promise<void>;
}

/** Inhalt eines Webhooks des Zahlungsdienstes. Kartendaten enthält er nie – nur Ergebnis und Zahlart. */
export const paymentWebhookSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(['payment.succeeded', 'payment.failed']),
  linkId: z.string().min(1).max(100),
  reference: z.uuid(),
  method: z.enum(['CARD', 'PAYPAL', 'TRANSFER'] satisfies PaymentMethod[]),
  occurredAt: z.iso.datetime(),
});
export type PaymentWebhook = z.infer<typeof paymentWebhookSchema>;
