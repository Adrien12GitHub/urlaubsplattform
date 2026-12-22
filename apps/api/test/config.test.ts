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

  it('übernimmt die öffentliche Adresse von Render, eine eigene geht vor', () => {
    const render = { ...base, RENDER_EXTERNAL_URL: 'https://beispiel.onrender.com' };
    expect(loadConfig(render).PUBLIC_URL).toBe('https://beispiel.onrender.com');
    expect(loadConfig({ ...render, PUBLIC_URL: 'https://eigene.example' }).PUBLIC_URL).toBe(
      'https://eigene.example',
    );
  });

  it('verlangt live ein langes SESSION_SECRET', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/mindestens 32 Zeichen/);
    const live = { ...base, NODE_ENV: 'production', PAYMENT_WEBHOOK_SECRET: 'w'.repeat(32) };
    expect(loadConfig({ ...live, SESSION_SECRET: 'a'.repeat(32) }).NODE_ENV).toBe('production');
  });

  it('verlangt live ein Geheimnis für den Zahlungs-Webhook, lokal ist es optional', () => {
    const live = { ...base, NODE_ENV: 'production', SESSION_SECRET: 'a'.repeat(32) };
    expect(() => loadConfig(live)).toThrow(/PAYMENT_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...live, PAYMENT_WEBHOOK_SECRET: 'w'.repeat(20) })).toThrow(
      /PAYMENT_WEBHOOK_SECRET/,
    );
    expect(loadConfig(base).PAYMENT_WEBHOOK_SECRET).toBeUndefined();
    expect(loadConfig(base).PUBLIC_URL).toBe('http://localhost:5173');
  });
});
