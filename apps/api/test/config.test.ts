import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const base = { DATABASE_URL: 'postgresql://x@localhost/db', SESSION_SECRET: 'a'.repeat(16) };

describe('Konfiguration', () => {
  it('setzt Standardwerte', () => {
    expect(loadConfig(base)).toMatchObject({ NODE_ENV: 'development', PORT: 3000 });
  });

  it('bricht mit verständlicher Meldung ab, wenn DATABASE_URL fehlt', () => {
    expect(() => loadConfig({ SESSION_SECRET: 'a'.repeat(16) })).toThrow(/DATABASE_URL/);
  });

  it('verlangt live ein langes SESSION_SECRET', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/mindestens 32 Zeichen/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(32) }).NODE_ENV).toBe(
      'production',
    );
  });
});
