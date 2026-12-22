import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2, Stufen A und AA – dazu gehört der Kontrast von mindestens 4,5 : 1 */
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Automatische Prüfung der aktuellen Maske; bei Verstößen nennt der Test Regel und Element. */
export async function expectAccessible(page: Page, mask: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
  const found = violations.map((v) => `${v.id}: ${v.nodes.map((node) => node.target.join(' ')).join(' | ')}`);
  expect.soft(found, `Barrierefreiheit „${mask}“`).toEqual([]);
}
