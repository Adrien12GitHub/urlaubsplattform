import { expect, test } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';

const STEPS = 22;

test('Geführte Demo: mit „Weiter“ durch den ganzen Fall, danach zurücksetzen', async ({ page, request }) => {
  test.setTimeout(180_000);
  // Reste eines abgebrochenen Laufs entfernen
  expect((await request.post('/api/demo/reset')).status()).toBe(204);
  await page.goto('/login');
  await page.getByRole('button', { name: 'Demo starten' }).click();
  const panel = page.getByRole('region', { name: 'Untertitel und Steuerung' });
  await expect(panel).toBeFocused();
  await expect(panel).toContainText(`Schritt 1 von ${STEPS}`);
  await expect(panel).toContainText('Lena Hoffmann · organisiert die Reise');
  await expect(page.getByRole('link', { name: /Weekend Hamburg · Demo/ })).toBeVisible();

  // Pause: Ab jetzt bestimmt der Test das Tempo – mit den Tasten der Regie
  await page.keyboard.press('Space');
  await expect(panel.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expectAccessible(page, 'Geführte Demo');

  for (let step = 1; step < STEPS; step += 1) {
    await expect(panel).toHaveAttribute('data-tour-step', String(step), { timeout: 40_000 });
    await expect(panel.getByRole('status')).toBeEmpty({ timeout: 40_000 });
    await expect(panel).not.toContainText('nicht geklappt');
    if (step === 3) {
      // Neu laden: Die Tour merkt sich ihren Stand; zurück und wieder vor wiederholt nichts.
      await page.reload();
      await expect(panel).toContainText('Schritt 3 von');
      await page.keyboard.press('ArrowLeft');
      await expect(panel).toHaveAttribute('data-tour-step', '2');
      await expect(page.getByRole('heading', { name: 'Reise anlegen' })).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(panel).toHaveAttribute('data-tour-step', '3');
      await expect(panel.getByRole('status')).toBeEmpty();
    }
    if (step === 11) {
      // Sofías Ansicht ist englisch, die Regie bleibt deutsch
      await expect(page.getByText('Your payment was declined.')).toBeVisible();
      await expect(panel).toContainText('Sofía meldet das Problem');
      await expectAccessible(page, 'Geführte Demo, Sofía');
    }
    await page.keyboard.press('ArrowRight');
  }

  await expect(panel).toHaveAttribute('data-tour-step', String(STEPS));
  await expect(page.getByRole('cell', { name: 'Reise gebucht → Alle sitzen im Zug' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(panel).toContainText('Ende der Demo');
  await panel.getByRole('button', { name: 'Selbst ausprobieren' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(panel).toHaveCount(0);

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Demo zurücksetzen' }).click();
  await expect(page.getByText('Zurückgesetzt – alles wieder wie am Anfang.')).toBeVisible();
  await page.getByRole('button', { name: /Lena Hoffmann/ }).click();
  await expect(page.getByRole('link', { name: /Weekend Hamburg/ })).toHaveCount(1);
});
