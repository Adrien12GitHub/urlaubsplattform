import { describe, expect, it } from 'vitest';
import de from './locales/de.json';
import en from './locales/en.json';

/** Sammelt alle Schlüssel als Pfade, z. B. "login.title". */
function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('Übersetzungen', () => {
  it('haben in DE und EN dieselben Schlüssel', () => {
    expect(keys(en).sort()).toEqual(keys(de).sort());
  });

  it('enthalten keine leeren Texte', () => {
    for (const locale of [de, en]) {
      const empty = keys(locale).filter((path) => {
        const value = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], locale);
        return typeof value !== 'string' || value.trim() === '';
      });
      expect(empty).toEqual([]);
    }
  });
});
