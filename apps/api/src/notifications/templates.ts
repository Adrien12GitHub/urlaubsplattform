import type { Language } from '@urlaub/domain';

const LOCALE: Record<Language, string> = { de: 'de-DE', en: 'en-GB' };

function money(cents: number, language: Language): string {
  return new Intl.NumberFormat(LOCALE[language], { style: 'currency', currency: 'EUR' }).format(cents / 100);
}

export interface PaymentMailInput {
  language: Language;
  name: string;
  tripTitle: string;
  destination: string;
  amountCents: number;
  url: string;
}

/** E-Mail „Zahlungslink“ in der Sprache der Reisenden (Sofía: Englisch) */
export function paymentLinkMail(input: PaymentMailInput): { subject: string; text: string } {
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

/** Erinnerung des Buchungs-Agenten, wenn der Anteil nach 24 Std. noch offen ist */
export function paymentReminderMail(input: PaymentMailInput): { subject: string; text: string } {
  const amount = money(input.amountCents, input.language);
  if (input.language === 'en') {
    return {
      subject: `Reminder: your share for “${input.tripTitle}” is still open`,
      text: [
        `Hi ${input.name},`,
        '',
        `your share of ${amount} for the trip to ${input.destination} is still open.`,
        `Pay here: ${input.url}`,
        '',
        'The booking can only be confirmed once everyone has paid.',
        '',
        'Your holiday platform',
      ].join('\n'),
    };
  }
  return {
    subject: `Erinnerung: Dein Anteil für „${input.tripTitle}“ ist noch offen`,
    text: [
      `Hallo ${input.name},`,
      '',
      `dein Anteil von ${amount} für die Reise nach ${input.destination} ist noch offen.`,
      `Hier bezahlen: ${input.url}`,
      '',
      'Erst wenn alle bezahlt haben, können wir die Buchung bestätigen.',
      '',
      'Deine Urlaubsplattform',
    ].join('\n'),
  };
}

export interface MeetingPointMailInput {
  language: Language;
  name: string;
  tripTitle: string;
  date: Date;
  place: string;
  time: string;
  /** Freitext der Organisation – wird nicht übersetzt */
  message: string | null;
  train: string;
  fromStation: string;
  toStation: string;
  departureTime: string;
  platform: string;
  url: string;
  reminder: boolean;
}

/** „Treffpunkt an alle senden“ und die Erinnerung davor, in der Sprache der Reisenden */
export function meetingPointMail(input: MeetingPointMailInput): { subject: string; text: string } {
  const day = new Intl.DateTimeFormat(LOCALE[input.language], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(input.date);
  if (input.language === 'en') {
    return {
      subject: `${input.reminder ? 'Reminder: ' : ''}Meeting point for “${input.tripTitle}”: ${input.time}, ${input.place}`,
      text: [
        `Hi ${input.name},`,
        '',
        input.reminder ? 'you are meeting soon:' : 'here is where the group meets:',
        `Where: ${input.place}`,
        `When: ${day}, ${input.time}`,
        `Train: ${input.train}, ${input.fromStation} ${input.departureTime} to ${input.toStation}, platform ${input.platform}`,
        ...(input.message ? ['', `Message from the organiser: ${input.message}`] : []),
        '',
        ...(input.reminder ? [] : [`Please confirm that you have read this: ${input.url}`, '']),
        'Have a good trip!',
        'Your holiday platform',
      ].join('\n'),
    };
  }
  return {
    subject: `${input.reminder ? 'Erinnerung: ' : ''}Treffpunkt für „${input.tripTitle}“: ${input.time} Uhr, ${input.place}`,
    text: [
      `Hallo ${input.name},`,
      '',
      input.reminder ? 'gleich geht es los:' : 'hier trifft sich eure Gruppe:',
      `Wo: ${input.place}`,
      `Wann: ${day}, ${input.time} Uhr`,
      `Zug: ${input.train}, ${input.fromStation} ${input.departureTime} Uhr nach ${input.toStation}, Gleis ${input.platform}`,
      ...(input.message ? ['', `Nachricht der Organisation: ${input.message}`] : []),
      '',
      ...(input.reminder ? [] : [`Bitte bestätige, dass du das gelesen hast: ${input.url}`, '']),
      'Gute Reise!',
      'Deine Urlaubsplattform',
    ].join('\n'),
  };
}
