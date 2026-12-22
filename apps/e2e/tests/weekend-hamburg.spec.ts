import { expect, test, type Page } from '@playwright/test';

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

test('Lena legt eine Reise an, die Gruppe stimmt ab, Lena bucht und zahlt, Sofía meldet ihre abgelehnte Karte, Mara klärt', async ({
  page,
  browser,
}, testInfo) => {
  const title = `Hamburg ${testInfo.project.name} ${Date.now()}`;
  // Abstimmung endet standardmäßig in 7 Tagen; Termine liegen 5 und 6 Wochen voraus (A19).
  const [start1, end1, start2, end2] = [isoInDays(35), isoInDays(37), isoInDays(42), isoInDays(44)];

  // 1 · Lena: Startformular – erst leer absenden, Fehler stehen am Feld, Fokus auf dem ersten Fehler
  await signIn(page, 'Lena Hoffmann');
  await page.getByRole('link', { name: 'Reise anlegen' }).click();
  await page.getByRole('button', { name: 'Reise anlegen und einladen' }).click();
  await expect(page.getByLabel('Name der Reise')).toBeFocused();
  await expect(page.getByLabel('Name der Reise')).toHaveAccessibleDescription(/3 bis 80 Zeichen/);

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

  await page.getByRole('link', { name: 'Jetzt abstimmen' }).click();
  await page.getByRole('checkbox').first().check();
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
  await altona.getByRole('button', { name: /Angebot wählen & buchen/ }).click();

  await expect(page.getByRole('heading', { name: 'Anteile bezahlen' })).toBeVisible();
  const bookings = page.locator('.bookings');
  await expect(bookings).toContainText('Unterkunft: Reserviert', { timeout: 15_000 });
  await expect(bookings).toContainText('Bahn: Reserviert', { timeout: 15_000 });
  await expect(bookings).toContainText('ICE 512 · 2 Plätze');

  // 6 · Zahlung abwickeln: Lena bezahlt ihren Anteil beim (simulierten) Zahlungsdienst
  await page.getByRole('link', { name: /Jetzt bezahlen/ }).click({ timeout: 15_000 });
  await expect(page.getByRole('note')).toContainText('Testmodus');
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
  await katrin.getByRole('button', { name: '10 · Fehlgeschlagene Buchung klären' }).click();
  await katrin.getByRole('link', { name: new RegExp(`^${title}`) }).click();
  await expect(katrin.getByText('Aktiver Schritt: 10 · Fehlgeschlagene Buchung klären')).toBeVisible();
  await expect(katrin.locator('.bpmn-active')).toHaveCount(1);
  await expect(katrin.getByText('Jetzt hier', { exact: true })).toBeVisible();

  // 10 · Mara (Maske 4): findet den Fall, notiert intern und übernimmt den Vorschlag des Agenten (EN)
  const note = 'Kundin per Mail angeschrieben, neuer Link kommt';
  await signIn(page, 'Mara Klein');
  await page.getByLabel('Suche').fill(title);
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
