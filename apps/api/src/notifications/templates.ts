import type { Language } from '@urlaub/domain';

const LOCALE: Record<Language, string> = { de: 'de-DE', en: 'en-GB' };

function money(cents: number, language: Language): string {
  return new Intl.NumberFormat(LOCALE[language], { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

/** E-Mail „Zahlungslink“ in der Sprache der Reisenden (Sofía: Englisch) */
export function paymentLinkMail(input: {
  language: Language;
  name: string;
  tripTitle: string;
  destination: string;
  amountCents: number;
  url: string;
}): { subject: string; text: string } {
  const amount = money(input.amountCents, input.language);
  if (input.language === 'en') {
    return {
      subject: `Your share for “${input.tripTitle}”: ${amount}`,
      text: [
        `Hi ${input.name},`,
        '',
        `the offer for your trip to ${input.destination} is reserved. Your share is ${amount}.`,
        `Pay here: ${input.url}`,
        '',
        'Once everyone has paid, we confirm the booking.',
        '',
        'Your holiday platform',
      ].join('\n'),
    };
  }
  return {
    subject: `Dein Anteil für „${input.tripTitle}“: ${amount}`,
    text: [
      `Hallo ${input.name},`,
      '',
      `das Angebot für eure Reise nach ${input.destination} ist reserviert. Dein Anteil beträgt ${amount}.`,
      `Hier bezahlen: ${input.url}`,
      '',
      'Sobald alle bezahlt haben, bestätigen wir die Buchung.',
      '',
      'Deine Urlaubsplattform',
    ].join('\n'),
  };
}
