import nodemailer, { type Transporter } from 'nodemailer';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Benachrichtigung per E-Mail (docs/07-systeme.md). Lokal Mailpit, live ohne SMTP nur der Postausgang. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

const FROM = 'Urlaubsplattform <reise@urlaubsplattform.example>';

export class SmtpMailer implements Mailer {
  readonly #transport: Transporter;

  constructor(smtpUrl: string) {
    this.#transport = nodemailer.createTransport(smtpUrl);
  }

  async send(mail: Mail): Promise<void> {
    await this.#transport.sendMail({ from: FROM, ...mail });
  }
}

/** Ohne SMTP: Die Nachricht ist bereits als Outbox-Eintrag gespeichert („Postausgang“) – hier passiert nichts. */
export class OutboxOnlyMailer implements Mailer {
  async send(): Promise<void> {}
}

/** Für Tests: merkt sich gesendete E-Mails */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = [];

  async send(mail: Mail): Promise<void> {
    this.sent.push(mail);
  }
}

export function createMailer(smtpUrl: string | undefined): Mailer {
  return smtpUrl ? new SmtpMailer(smtpUrl) : new OutboxOnlyMailer();
}
