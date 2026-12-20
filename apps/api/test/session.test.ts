import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, readSessionAccountId } from '../src/auth/session.ts';

/** Minimaler Request-Ersatz: Cookie ist bereits „entsigniert“, damit nur die Ablauflogik geprüft wird. */
function requestWith(value: string | undefined, valid = true): FastifyRequest {
  return {
    cookies: value === undefined ? {} : { [SESSION_COOKIE]: 'signed' },
    unsignCookie: () => ({ valid, renew: false, value: valid ? value : null }),
  } as unknown as FastifyRequest;
}

describe('Sitzungs-Cookie', () => {
  const issuedAt = Date.UTC(2026, 11, 4, 12, 0);

  it('liefert die Konto-ID innerhalb der Gültigkeit', () => {
    expect(readSessionAccountId(requestWith(`abc-123.${issuedAt}`), issuedAt + 1000)).toBe('abc-123');
  });

  it('verwirft abgelaufene Sitzungen', () => {
    const tooLate = issuedAt + SESSION_MAX_AGE_SECONDS * 1000 + 1;
    expect(readSessionAccountId(requestWith(`abc-123.${issuedAt}`), tooLate)).toBeNull();
  });

  it.each([
    ['fehlendes Cookie', undefined, true],
    ['falsche Signatur', `abc-123.${issuedAt}`, false],
    ['ohne Zeitstempel', 'abc-123', true],
    ['Zeitstempel keine Zahl', 'abc-123.morgen', true],
    ['ohne Konto-ID', `.${issuedAt}`, true],
  ])('verwirft %s', (_label, value, valid) => {
    expect(readSessionAccountId(requestWith(value, valid), issuedAt)).toBeNull();
  });
});
