/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import de from './locales/de.json';
import en from './locales/en.json';

type Tree = { [key: string]: string | Tree };

/** Alle Texte als Pfad → Text, z. B. "login.title" → "Anmelden" */
function texts(tree: Tree, prefix = ''): Map<string, string> {
  return new Map(
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [[`${prefix}${key}`, value] as const]
        : [...texts(value, `${prefix}${key}.`)],
    ),
  );
}

const german = texts(de);
const english = texts(en);
const PLURAL = /_(zero|one|other)$/;
const known = new Set([...german.keys()].flatMap((key) => [key, key.replace(PLURAL, '')]));
const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).sort();

const sources = (files: Record<string, string>) =>
  Object.entries(files)
    .filter(([path]) => !path.includes('.test.') && !path.includes('/generated/'))
    .map(([, text]) => text);
const web = sources(
  import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
);
const server = sources(
  import.meta.glob<string>(['../../api/src/**/*.ts', '!../../api/src/generated/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);
const domain = sources(
  import.meta.glob<string>('../../../packages/domain/src/**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
);

const matches = (files: string[], pattern: RegExp) => [
  ...new Set(files.flatMap((text) => [...text.matchAll(pattern)].map((m) => m[1]!))),
];
const missing = (keys: string[]) => keys.filter((key) => !known.has(key));

describe('Übersetzungen DE/EN', () => {
  it('haben dieselben Schlüssel', () => {
    expect([...english.keys()].sort()).toEqual([...german.keys()].sort());
  });

  it('enthalten keine leeren Texte', () => {
    for (const locale of [german, english]) {
      expect([...locale].filter(([, text]) => text.trim() === '')).toEqual([]);
    }
  });

  it('verwenden dieselben Platzhalter', () => {
    const different = [...german].filter(
      ([key, text]) => placeholders(text).join() !== placeholders(english.get(key) ?? '').join(),
    );
    expect(different.map(([key]) => key)).toEqual([]);
  });

  it('englische Texte enthalten kein Deutsch', () => {
    const suspicious = [...english].filter(([, text]) =>
      /[äöüßÄÖÜ„]|\b(und|nicht|bitte|Reise|Uhr|Anteil)\b/.test(text),
    );
    expect(suspicious).toEqual([]);
  });
});

describe('Jeder verwendete Text ist übersetzt', () => {
  it('feste Schlüssel in der Oberfläche', () => {
    const used = matches(web, /\bt\(\s*'([\w.]+)'/g);
    expect(used.length).toBeGreaterThan(100);
    expect(missing(used)).toEqual([]);
  });

  it('Fehlercodes aus API und Domäne', () => {
    const fromApi = matches(server, /new HttpError\(\s*\d+,\s*(?:'[^']*'|`[^`]*`),\s*'(\w+)'/g);
    const fromDomain = [
      ...matches(domain, /(?:message|code): '((?!custom')\w+)'/g),
      ...matches(domain, /\.(?:min|max)\(\w+, '(\w+)'\)/g),
      ...matches(domain, /return '((?:meetingTime|date|before|too)\w*)'/g),
    ];
    expect(fromApi.length).toBeGreaterThan(5);
    expect(fromDomain.length).toBeGreaterThan(15);
    expect(missing([...fromApi, ...fromDomain].map((code) => `errors.${code}`))).toEqual([]);
  });

  it('AuditLog-Einträge', () => {
    const used = matches(server, /\baction:\s*(?:[^,'\n]*\?\s*)?'(\w+\.\w+)'(?=[^;]{0,80}entityType)/g);
    expect(used.length).toBeGreaterThan(20);
    expect(missing(used.map((action) => `auditActions.${action}`))).toEqual([]);
  });
});
