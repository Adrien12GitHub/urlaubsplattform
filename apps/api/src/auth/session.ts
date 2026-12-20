import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Zustandsloses Sitzungs-Cookie (ADR 0001): enthält nur Konto-ID und Ausstellungszeit, signiert mit SESSION_SECRET.
 * httpOnly (kein Zugriff aus JavaScript), SameSite=Lax (kein Mitsenden bei fremden POST-Anfragen),
 * live zusätzlich Secure. Das Konto wird bei jeder Anfrage aus der DB geladen – gelöschte Konten verlieren den Zugang.
 */
export const SESSION_COOKIE = 'urlaub_session';
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

export interface SessionOptions {
  secureCookies: boolean;
}

export function startSession(reply: FastifyReply, accountId: string, options: SessionOptions): void {
  reply.setCookie(SESSION_COOKIE, `${accountId}.${Date.now()}`, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: options.secureCookies,
    signed: true,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function endSession(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
}

/** Liefert die Konto-ID aus einem gültigen, nicht abgelaufenen Cookie – sonst `null`. */
export function readSessionAccountId(request: FastifyRequest, now = Date.now()): string | null {
  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;

  const separator = unsigned.value.lastIndexOf('.');
  const accountId = unsigned.value.slice(0, separator);
  const issuedAt = Number(unsigned.value.slice(separator + 1));
  if (separator <= 0 || !Number.isFinite(issuedAt)) return null;
  if (now - issuedAt > SESSION_MAX_AGE_SECONDS * 1000) return null;
  return accountId;
}
