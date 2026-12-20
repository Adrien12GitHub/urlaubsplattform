import type { Db } from '../db.ts';
import type { GlobalRole, Language } from '../generated/prisma/client.ts';

/**
 * Seed-Personas aus docs/01-personas.md. E-Mail-Adressen nutzen die reservierte Domain example.org,
 * damit nie echte Postfächer angeschrieben werden.
 */
interface CustomerPersona {
  login: string;
  name: string;
  email: string;
  language: Language;
  /** Testmerkmal: Der Zahlungs-Mock lehnt ihre Karte ab (Szenario „Zahlungsfehler“, docs/07-systeme.md) */
  declinesCards?: boolean;
}

interface StaffPersona {
  login: string;
  displayName: string;
  globalRole: GlobalRole;
  canLogin: boolean;
}

export const CUSTOMER_PERSONAS: readonly CustomerPersona[] = [
  { login: 'lena', name: 'Lena Hoffmann', email: 'lena.hoffmann@example.org', language: 'de' },
  {
    login: 'sofia',
    name: 'Sofía Martínez',
    email: 'sofia.martinez@example.org',
    language: 'en',
    declinesCards: true,
  },
  { login: 'jonas', name: 'Jonas Keller', email: 'jonas.keller@example.org', language: 'de' },
  { login: 'mia', name: 'Mia Bauer', email: 'mia.bauer@example.org', language: 'de' },
  { login: 'paul', name: 'Paul Thiel', email: 'paul.thiel@example.org', language: 'de' },
];

export const STAFF_PERSONAS: readonly StaffPersona[] = [
  { login: 'mara', displayName: 'Mara Klein', globalRole: 'BOOKING_STAFF', canLogin: true },
  { login: 'tobias', displayName: 'Tobias Wagner', globalRole: 'BOOKING_STAFF', canLogin: true },
  { login: 'katrin', displayName: 'Katrin Berger', globalRole: 'BOOKING_LEAD', canLogin: true },
  { login: 'agent', displayName: 'Buchungs-Agent', globalRole: 'PLATFORM_AGENT', canLogin: false },
];

/** Legt die Personas an oder aktualisiert sie – mehrfach ausführbar, ohne Duplikate. */
export async function seedPersonas(db: Db): Promise<void> {
  for (const p of CUSTOMER_PERSONAS) {
    const traveler = await db.traveler.upsert({
      where: { email: p.email },
      update: { name: p.name, language: p.language, declinesCards: p.declinesCards ?? false },
      create: { name: p.name, email: p.email, language: p.language, declinesCards: p.declinesCards ?? false },
    });
    await db.userAccount.upsert({
      where: { login: p.login },
      update: { displayName: p.name, travelerId: traveler.id, globalRole: null, canLogin: true },
      create: { login: p.login, displayName: p.name, travelerId: traveler.id },
    });
  }
  for (const p of STAFF_PERSONAS) {
    await db.userAccount.upsert({
      where: { login: p.login },
      update: { displayName: p.displayName, globalRole: p.globalRole, canLogin: p.canLogin },
      create: { login: p.login, displayName: p.displayName, globalRole: p.globalRole, canLogin: p.canLogin },
    });
  }
}
