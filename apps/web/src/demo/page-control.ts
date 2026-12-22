/** Bedient die echte Seite wie ein Mensch: finden, sichtbar machen, klicken, ausfüllen. */
const POLL_MS = 100;
/** Reservierung, Zahlungslink und Agent laufen im Hintergrund und brauchen einige Sekunden. */
const TIMEOUT_MS = 30_000;

export function findVisible(selector: string): HTMLElement | null {
  const elements = document.querySelectorAll<HTMLElement>(selector);
  return [...elements].find((element) => element.getClientRects().length > 0) ?? null;
}

export async function waitForElement(
  selector: string,
  signal: AbortSignal,
  timeoutMs = TIMEOUT_MS,
): Promise<HTMLElement | null> {
  const deadline = Date.now() + timeoutMs;
  while (!signal.aborted) {
    const element = findVisible(selector);
    if (element) return element;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return null;
}

/** Große Bereiche oben ausrichten, kleine in die Mitte des freien Platzes */
export function reveal(element: HTMLElement): void {
  const fits = element.getBoundingClientRect().height < window.innerHeight / 2;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block: fits ? 'center' : 'start', behavior: calm ? 'auto' : 'smooth' });
}

/** Wartet kurz, bis ein Knopf bedienbar ist (z. B. gesperrt, solange noch geladen wird). */
export async function waitUntilEnabled(element: HTMLElement, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (element.matches(':disabled') && !signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** React bemerkt eine Änderung nur über den Setter des Browsers und ein echtes Eingabe-Ereignis. */
export function fillField(element: HTMLElement, value: string): void {
  const prototype =
    element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}
