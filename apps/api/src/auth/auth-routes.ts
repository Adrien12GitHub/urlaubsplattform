import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { HttpError } from '../http-error.ts';
import { endSession, readSessionAccountId, startSession, type SessionOptions } from './session.ts';

const LoginBody = z.object({ login: z.string().min(1).max(50) });

/** Was die Oberfläche über die angemeldete Person wissen darf – keine E-Mail, keine internen Felder. */
export interface CurrentUser {
  id: string;
  login: string;
  displayName: string;
  globalRole: string | null;
  language: 'de' | 'en';
}

export async function loadCurrentUser(db: Db, request: FastifyRequest): Promise<CurrentUser | null> {
  const accountId = readSessionAccountId(request);
  if (!accountId) return null;
  const account = await db.userAccount.findUnique({ where: { id: accountId }, include: { traveler: true } });
  if (!account?.canLogin) return null;
  return {
    id: account.id,
    login: account.login,
    displayName: account.displayName,
    globalRole: account.globalRole,
    language: account.traveler?.language ?? 'de',
  };
}

export async function authRoutes(app: FastifyInstance, opts: { db: Db; session: SessionOptions }) {
  const { db, session } = opts;

  // Persona-Auswahl für die Demo: nur Anzeigename und Login, keine personenbezogenen Daten.
  app.get('/api/auth/personas', async () => {
    const accounts = await db.userAccount.findMany({
      where: { canLogin: true },
      select: { login: true, displayName: true, globalRole: true },
      orderBy: { displayName: 'asc' },
    });
    return { personas: accounts };
  });

  app.post('/api/auth/login', async (request, reply) => {
    const { login } = LoginBody.parse(request.body);
    const account = await db.userAccount.findUnique({ where: { login } });
    if (!account?.canLogin) throw new HttpError(401, 'Unbekannte Persona');
    startSession(reply, account.id, session);
    return { ok: true };
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    endSession(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request) => {
    const user = await loadCurrentUser(db, request);
    if (!user) throw new HttpError(401, 'Nicht angemeldet');
    return { user };
  });
}
