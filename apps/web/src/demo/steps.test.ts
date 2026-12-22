/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import de from '../locales/de.json';
import en from '../locales/en.json';
import { pickVoice, readingTime } from './sound.ts';
import { fillPlaceholders, TOUR_STEPS } from './steps.ts';

const markup = Object.values(
  import.meta.glob<string>(['../pages/*.tsx', '../components/*.tsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).join('\n');

describe('Drehbuch der Demo', () => {
  it('hat zu jedem Schritt genau einen Untertitel in beiden Sprachen', () => {
    const ids = TOUR_STEPS.map((step) => step.id).sort();
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(de.demo.steps).sort()).toEqual(ids);
    expect(Object.keys(en.demo.steps).sort()).toEqual(ids);
  });

  it('spielt die vier Schritte des Testfalls in ihrer Reihenfolge', () => {
    const chapters = TOUR_STEPS.map((step) => step.chapter);
    expect(chapters.filter((chapter, i) => chapter !== chapters[i - 1])).toEqual([
      'plan',
      'paymentError',
      'handleCase',
      'finish',
    ]);
  });

  it('zeigt nur auf Stellen, die es in den Ansichten gibt', () => {
    const names = [...JSON.stringify(TOUR_STEPS).matchAll(/data-tour=\\"([^\\]+)\\"/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(20);
    // Zusammengesetzte Namen (`trip-${…}`) am festen Anfang erkennen
    const missing = names.filter(
      (name) =>
        !markup.includes(`data-tour="${name}"`) &&
        !markup.includes(`'${name}'`) &&
        !markup.includes(`data-tour={\`${name.split('-')[0]}-$`) &&
        !markup.includes(`data-tour={\`${name.split('-').slice(0, 2).join('-')}-$`),
    );
    expect(missing).toEqual([]);
  });
});

describe('Hilfen der Demo', () => {
  it('setzt Platzhalter ein und lässt unbekannte stehen', () => {
    expect(fillPlaceholders('/trips/{trip}/{x}', { trip: '42' })).toBe('/trips/42/{x}');
  });

  it('gibt langen Untertiteln mehr Zeit, kurzen eine Mindestzeit', () => {
    expect(readingTime('Kurz.')).toBe(2_500);
    expect(readingTime('Wort '.repeat(20))).toBe(7_600);
  });

  it('wählt eine Stimme der Sprache, am liebsten eine auf dem Gerät', () => {
    const voice = (lang: string, localService: boolean) => ({ lang, localService }) as SpeechSynthesisVoice;
    const [remote, local, english] = [voice('de-DE', false), voice('de-AT', true), voice('en-GB', true)];
    expect(pickVoice([remote, english, local], 'de')).toBe(local);
    expect(pickVoice([remote, english], 'de')).toBe(remote);
    expect(pickVoice([remote], 'en')).toBeNull();
  });
});
