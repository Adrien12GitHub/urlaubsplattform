import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';

/** Datum `days` Tage ab heute als yyyy-mm-dd (Kalendertag, ohne Uhrzeit) */
function isoInDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function signIn(page: Page, name: string) {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(name) }).click();
}

async function signOut(page: Page, label: 'Abmelden' | 'Sign out') {
  await page.getByRole('button', { name: label }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('Weekend Hamburg: von „Wir fahren weg“ bis „Alle sitzen im Zug“', async ({
  page,
  browser,
}, testInfo) => {
  const title = `Hamburg ${testInfo.project.name} ${Date.now()}`;
  // Abstimmung endet standardmäßig in 7 Tagen; Termine liegen 5 und 6 Wochen voraus (A19).
  const [start1, end1, start2, end2] = [isoInDays(35), isoInDays(37), isoInDays(42), isoInDays(44)];

  // 1 · Lena: Startformular – erst leer absenden, Fehler stehen am Feld, Fokus auf dem ersten Fehler
  await page.goto('/login');
  await expectAccessible(page, 'Anmelden');
  await signIn(page, 'Lena Hoffmann');
  await expect(page.getByRole('heading', { name: 'Meine Reisen' })).toBeVisible();
  await expectAccessible(page, 'Meine Reisen');
  await page.getByRole('link', { name: 'Reise anlegen' }).click();
  // Nach dem Seitenwechsel: Titel und Fokus wie bei einer neu geladenen Seite
  await expect(page).toHaveTitle('Reise anlegen · Urlaubsplattform');
  await expect(page.locator('main')).toBeFocused();
  await page.getByRole('button', { name: 'Reise anlegen und einladen' }).click();
  await expect(page.getByLabel('Name der Reise')).toBeFocused();
  await expect(page.getByLabel('Name der Reise')).toHaveAccessibleDescription(/3 bis 80 Zeichen/);
  await expectAccessible(page, 'Startformular mit Fehlern');

  await page.getByLabel('Name der Reise').fill(title);
  await page.getByLabel('Reiseziel').fill('Hamburg');
  await page.getByLabel('Hinfahrt').first().fill(start1);
  await page.getByLabel('Rückfahrt').first().fill(end1);
  await page.getByRole('button', { name: 'Weiteren Termin vorschlagen' }).click();
  await page.getByLabel('Hinfahrt').nth(1).fill(start2);
  await page.getByLabel('Rückfahrt').nth(1).fill(end2);
  await page.getByLabel('Budget pro Person (€)').fill('120');
  await page.getByLabel('Name', { exact: true }).fill('Sofía Martínez');
  await page.getByLabel('E-Mail').fill('sofia.martinez@example.org');
  await page.locator('#person-0-language').selectOption('en');
  await page.getByRole('button', { name: 'Reise anlegen und einladen' }).click();

  // 2 · Statusansicht: Prozess wartet auf die Abstimmung der Gruppe
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Termine abstimmen' })).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toContainText('In Planung');

  await expectAccessible(page, 'Unsere Reise');
  await page.getByRole('link', { name: 'Jetzt abstimmen' }).click();
  await page.getByRole('checkbox').first().check();
  await expectAccessible(page, 'Maske 1');
  await page.getByRole('button', { name: 'Meine Termine speichern' }).click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await signOut(page, 'Abmelden');

  // 3 · Sofía (Englisch): Maske 1 mit allen vier Schritten
  await signIn(page, 'Sofía Martínez');
  await expect(page.getByRole('heading', { name: 'My trips' })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('link', { name: 'Vote now' }).click();
  await expect(page.getByRole('heading', { name: 'When can you go?' })).toBeVisible();
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: 'Save my dates' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'How long?' })).toBeFocused();
  await page.getByRole('button', { name: 'Looks good' }).click();
  await expect(page.getByRole('heading', { name: 'Where to?' })).toBeVisible();
  await page.getByRole('button', { name: 'Looks good' }).click();
  await page.getByLabel('Your idea').fill('Harbour tour');
  await page.getByRole('button', { name: 'Add idea' }).click();
  await expect(page.getByText('Harbour tour')).toBeVisible();
  // Mitreisende sehen keinen Abschluss-Knopf (Rechte-Matrix)
  await expect(page.getByRole('button', { name: 'Set the dates' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Done' }).click();
  await signOut(page, 'Sign out');

  // 4 · Lena schließt ab: Gateway „Sind alle zufrieden?“ = Ja → Meilenstein „Reiseplan steht“
  await signIn(page, 'Lena Hoffmann');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('link', { name: 'Jetzt abstimmen' }).click();
  await expect(page.getByLabel('Termin für die Reise')).toContainText('2 Zusagen');
  await page.getByRole('button', { name: 'Termin festlegen' }).click();

  await expect(page.locator('[aria-current="step"]')).toContainText('Reiseplan steht');
  await expect(page.getByRole('heading', { name: 'Angebote vergleichen' })).toBeVisible();
  await expect(page.getByText('Reisezeitraum')).toBeVisible();
  await expect(page.getByText('Neuer Stand: Reiseplan steht.')).toBeVisible();

  // 5 · Maske 2: Angebote vergleichen, Gateway „Preislich in Ordnung?“ = Ja → Buchungen über die Outbox
  await page.getByRole('link', { name: 'Angebote vergleichen' }).click();
  const altona = page.getByRole('article', { name: /Hostel Altona/ });
  await expect(altona).toContainText('115,00 € pro Person');
  await expect(altona).toContainText('Im Budget');
  await expect(page.getByRole('article', { name: /Hotel Hafenblick/ })).toContainText('Über dem Budget');
  await expectAccessible(page, 'Maske 2');
  await altona.getByRole('button', { name: /Angebot wählen & buchen/ }).click();

  await expect(page.getByRole('heading', { name: 'Anteile bezahlen' })).toBeVisible();
  const bookings = page.locator('.bookings');
  await expect(bookings).toContainText('Unterkunft: Reserviert', { timeout: 15_000 });
  await expect(bookings).toContainText('Bahn: Reserviert', { timeout: 15_000 });
  await expect(bookings).toContainText('ICE 512 · 2 Plätze');

  // 6 · Zahlung abwickeln: Lena bezahlt ihren Anteil beim (simulierten) Zahlungsdienst
  await page.getByRole('link', { name: /Jetzt bezahlen/ }).click({ timeout: 15_000 });
  await expect(page.getByRole('note')).toContainText('Testmodus');
  await expectAccessible(page, 'Zahlseite');
  await page.getByRole('button', { name: /bezahlen$/ }).click();
  await expect(page.getByRole('heading', { name: 'Zahlung erfolgreich' })).toBeVisible();
  await page.getByRole('link', { name: 'Zurück zur Reise' }).click();
  await expect(page.getByText('Wer hat bezahlt (1 von 2)')).toBeVisible();
  await expect(page.getByText('Du hast bezahlt. Wir warten auf die anderen.')).toBeVisible();
  await signOut(page, 'Abmelden');

  // 7 · Fehlerfall Sofía (EN): Testdienst lehnt ihre Karte ab
  await signIn(page, 'Sofía Martínez');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('link', { name: /Pay now/ }).click();
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByRole('heading', { name: 'Payment declined' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the trip' }).click();
  await expect(page.getByText('Your payment was declined.')).toBeVisible();
  await expect(page.getByText('Your share: €115.00 · ✗ Payment declined · Card')).toBeVisible();
  await signOut(page, 'Sign out');

  // 8 · Lena sieht, wer bezahlt hat – ohne Zahlungsdetails der anderen
  await signIn(page, 'Lena Hoffmann');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByText('Sofía Martínez: ✗ Abgelehnt')).toBeVisible();
  await expect(page.getByText('Lena Hoffmann (du): ✓ Bezahlt')).toBeVisible();
  await signOut(page, 'Abmelden');

  // 9 · Sofía meldet das Problem – danach sieht sie nur „We're on it“
  await signIn(page, 'Sofía Martínez');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await page.getByText('Report a problem', { exact: true }).click();
  await page.getByRole('button', { name: 'Report problem' }).click();
  await expect(page.getByLabel('What is wrong?')).toHaveAccessibleDescription(/describe the problem/);
  await expectAccessible(page, 'Our trip with a problem (EN)');
  await page.getByLabel('What is wrong?').fill('My card was declined. Can I pay another way?');
  await page.getByRole('button', { name: 'Report problem' }).click();
  await expect(page.getByRole('heading', { name: "We're on it" })).toBeVisible();
  await expect(page.getByRole('heading', { name: "We're sorting out a problem" })).toBeVisible();
  await signOut(page, 'Sign out');

  // Katrin überwacht im eigenen Browser: Dashboard → Schritt → Einzelfall. Ab hier lädt sie die Seite nie neu.
  const katrin = await (await browser.newContext()).newPage();
  await signIn(katrin, 'Katrin Berger');
  await expect(katrin.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(katrin.getByRole('row', { name: new RegExp(title) })).toContainText('Problem gemeldet');
  await expectAccessible(katrin, 'Dashboard');
  await katrin.getByRole('button', { name: '10 · Fehlgeschlagene Buchung klären' }).click();
  await katrin.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await expect(katrin.getByText('Aktiver Schritt: 10 · Fehlgeschlagene Buchung klären')).toBeVisible();
  await expect(katrin.locator('.bpmn-active')).toHaveCount(1);
  await expect(katrin.getByText('Jetzt hier', { exact: true })).toBeVisible();
  await expectAccessible(katrin, 'Einzelfall mit BPMN');

  // 10 · Mara (Maske 4): findet den Fall, notiert intern und übernimmt den Vorschlag des Agenten (EN)
  const note = 'Kundin per Mail angeschrieben, neuer Link kommt';
  await signIn(page, 'Mara Klein');
  await page.getByLabel('Suche').fill(title);
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeVisible();
  await expectAccessible(page, 'Maske 4, Liste');
  await page
    .getByRole('row', { name: new RegExp(title) })
    .getByRole('link')
    .click();
  await expect(page.getByText('Sofía Martínez: Abgelehnt (Karte)')).toBeVisible();
  await expect(page.getByText('Bevorzugte Sprache: Englisch')).toBeVisible();
  await page.getByLabel('Neue interne Notiz').fill(note);
  await page.getByRole('button', { name: 'Notiz speichern' }).click();
  await expect(page.getByText(note)).toBeVisible();
  await expect(page.getByText('Vorschlag des Agenten:')).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page, 'Maske 4, Fall');
  await page.getByRole('link', { name: /^Freigaben/ }).click();
  await expect(page.getByRole('heading', { name: 'Freigaben' })).toBeVisible();
  await expectAccessible(page, 'Maske 5');
  await page.goBack();
  await page.getByRole('button', { name: 'Übernehmen: Zahlungslink neu senden an Sofía Martínez' }).click();
  await expect(page.getByText('Neuer Zahlungslink ist unterwegs.')).toBeVisible();
  await signOut(page, 'Abmelden');
  await expect(katrin.getByRole('cell', { name: 'Zahlungslink neu gesendet' })).toBeVisible();

  // 11 · Sofía zahlt mit dem neuen Link per PayPal; Aufgabe 10 erledigt → Reise gebucht
  await signIn(page, 'Sofía Martínez');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByText(note)).toHaveCount(0);
  await page.getByRole('link', { name: /Pay now/ }).click({ timeout: 15_000 });
  await page.getByRole('radio', { name: 'PayPal' }).check();
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByRole('heading', { name: 'Payment successful' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the trip' }).click();
  await expect(page.locator('[aria-current="step"]')).toContainText('Trip booked', { timeout: 15_000 });
  await expect(page.getByText('The problem you reported has been resolved.')).toBeVisible();
  await expect(page.getByText(note)).toHaveCount(0);

  // Echtzeit: Katrin sieht den neuen Stand ohne Neuladen
  await expect(katrin.getByText('Aktiver Schritt: 8 · Treffpunkt festlegen')).toBeVisible();
  await expect(katrin.getByRole('cell', { name: 'Reiseplan steht → Reise gebucht' })).toBeVisible();
  await expect(page.getByText('The organiser is setting the meeting point.')).toBeVisible();
  await expect(page.getByText(/ICE 512 · 2 seats/)).toBeVisible();
  await signOut(page, 'Sign out');

  // 12 · Lena legt den Treffpunkt fest (Maske 3) – nur mit der Tastatur
  await signIn(page, 'Lena Hoffmann');
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await page.getByRole('link', { name: 'Treffpunkt festlegen' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Treffpunkt festlegen' })).toBeVisible();
  await expect(page.locator('main')).toBeFocused();
  const time = page.getByLabel('Uhrzeit');
  await expect(time).toHaveValue('13:50');
  await time.fill('14:30');
  await expect(time).toHaveAccessibleDescription(/vor der Abfahrt liegen/);
  await expect(page.getByRole('button', { name: 'An alle senden' })).toBeDisabled();
  await expectAccessible(page, 'Maske 3 mit Fehler');
  await time.fill('13:50');
  await expect(time).toHaveAccessibleDescription('22 Minuten vor der Abfahrt');
  await page.getByLabel('Treffpunkt', { exact: true }).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Augsburg Hbf, Haupteingang');
  await expect(page.getByText('Geht an alle 2 Personen')).toBeVisible();
  await page.getByRole('button', { name: 'An alle senden' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Wer hat gelesen (1 von 2)')).toBeVisible();
  await expect(page.getByText('Sofía Martínez: ○ noch nicht gelesen')).toBeVisible();
  await expectAccessible(page, 'Unsere Reise mit Treffpunkt');
  await expect(katrin.getByText('Aktiver Schritt: 9 · Am Bahnhof treffen')).toBeVisible();

  // 13 · Sofía liest ihn auf Englisch im eigenen Browser; Lena sieht das ohne Neuladen
  const sofia = await (await browser.newContext()).newPage();
  await signIn(sofia, 'Sofía Martínez');
  await sofia.getByRole('link', { name: new RegExp(title) }).click();
  await expect(sofia.getByText('Augsburg Hbf, Haupteingang', { exact: true })).toBeVisible();
  await expect(sofia.getByText('Who has read it')).toHaveCount(0);
  await expect(sofia.getByRole('button', { name: 'Demo: simulate departure' })).toHaveCount(0);
  await sofia.getByRole('button', { name: 'Got it' }).click();
  await expect(sofia.getByText('All set. See you at the meeting point!')).toBeVisible();
  await expect(page.getByText('Wer hat gelesen (2 von 2)')).toBeVisible();

  // 14 · Abfahrt (im Demo-Modus simuliert): alle Ansichten zeigen „Alle sitzen im Zug“
  await page.getByRole('button', { name: 'Demo: Abfahrt simulieren' }).click();
  await expect(page.locator('[aria-current="step"]')).toContainText('Alle sitzen im Zug');
  await expect(page.getByText('Alle sitzen im Zug. Gute Reise!')).toBeVisible();
  await expect(sofia.locator('[aria-current="step"]')).toContainText('All aboard');
  await expect(katrin.getByText('Prozess abgeschlossen')).toBeVisible();
  await expect(katrin.getByRole('cell', { name: 'Reise gebucht → Alle sitzen im Zug' })).toBeVisible();
  await sofia.context().close();
  await katrin.context().close();
});

test('Seed „Weekend Hamburg“: Paul sieht die laufende Abstimmung', async ({ page }) => {
  await signIn(page, 'Paul Thiel');
  await page.getByRole('link', { name: /Weekend Hamburg/ }).click();
  await expect(page.getByText('5 Personen', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Jetzt abstimmen' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  await expect(page.getByRole('checkbox', { name: /3 Zusagen/ })).not.toBeChecked();
  // Paul ist Mitreisender: kein Abschluss der Abstimmung (Rechte-Matrix)
  await expect(page.getByRole('heading', { name: 'Abstimmung abschließen' })).toHaveCount(0);
});
