import type { Actor } from '@urlaub/domain';
import type { FastifyRequest } from 'fastify';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { readSessionAccountId } from './session.ts';

/** Angemeldete Person, wie die Policy sie braucht – plus Anzeigename für das AuditLog. */
export interface RequestActor extends Actor {
  accountId: string;
  displayName: string;
  /** Nur für die Prüfung „eigene E-Mail nicht noch einmal einladen“; geht nie in Antworten oder Logs. */
  email: string | null;
}

export async function requireActor(db: Db, request: FastifyRequest): Promise<RequestActor> {
  const accountId = readSessionAccountId(request);
  const account = accountId
    ? await db.userAccount.findUnique({ where: { id: accountId }, include: { traveler: true } })
    : null;
  if (!account?.canLogin) throw new HttpError(401, 'Nicht angemeldet');
  return toActor(account);
}

/** Für Seed und Demo: handelt im Namen einer Persona, ohne Sitzung. */
export async function requireActorByLogin(db: Db, login: string): Promise<RequestActor> {
  const account = await db.userAccount.findUnique({ where: { login }, include: { traveler: true } });
  if (!account) throw new Error(`Persona ${login} fehlt – erst Personas seeden`);
  return toActor(account);
}

function toActor(account: {
  id: string;
  displayName: string;
  globalRole: RequestActor['globalRole'];
  travelerId: string | null;
  traveler: { email: string } | null;
}): RequestActor {
  return {
    accountId: account.id,
    displayName: account.displayName,
    globalRole: account.globalRole,
    travelerId: account.travelerId,
    email: account.traveler?.email ?? null,
  };
}
