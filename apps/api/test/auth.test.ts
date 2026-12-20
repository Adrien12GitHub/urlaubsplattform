import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS } from '../src/auth/session.ts';
import type { Db } from '../src/db.ts';
import { loginAs, testApp, testDb } from './helpers.ts';

let db: Db;
let app: FastifyInstance;

beforeAll(async () => {
  db = testDb();
  app = await testApp(db);
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('Persona-Login', () => {
  it('listet alle anmeldbaren Personas, aber nicht den Agenten', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/personas' });
    expect(res.statusCode).toBe(200);
    const logins = res.json().personas.map((p: { login: string }) => p.login);
    expect(logins).toEqual(
      expect.arrayContaining(['lena', 'sofia', 'jonas', 'mia', 'paul', 'mara', 'tobias', 'katrin']),
    );
    expect(logins).not.toContain('agent');
  });

  it('gibt in der Persona-Liste keine E-Mail-Adressen heraus', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/personas' });
    expect(res.body).not.toContain('@example.org');
  });

  it('setzt ein httpOnly-, SameSite=Lax-Cookie und liefert danach die angemeldete Person', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'lena' } });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    expect(cookie?.secure).toBeFalsy();

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${cookie?.name}=${cookie?.value}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).toMatchObject({
      login: 'lena',
      displayName: 'Lena Hoffmann',
      globalRole: null,
      language: 'de',
    });
  });

  it('liefert Sprache und Rolle je Persona', async () => {
    const sofia = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: await loginAs(app, 'sofia') },
    });
    expect(sofia.json().user.language).toBe('en');
    const katrin = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: await loginAs(app, 'katrin') },
    });
    expect(katrin.json().user.globalRole).toBe('BOOKING_LEAD');
  });

  it('setzt live das Secure-Flag', async () => {
    const secureApp = await testApp(db, { secureCookies: true });
    const res = await secureApp.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { login: 'lena' },
    });
    expect(res.cookies[0]?.secure).toBe(true);
    await secureApp.close();
  });

  it('lehnt unbekannte Personas und den Agenten ab', async () => {
    for (const login of ['unbekannt', 'agent']) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login } });
      expect(res.statusCode).toBe(401);
      expect(res.cookies).toHaveLength(0);
    }
  });

  it('antwortet auf ungültige Eingaben mit 400', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: '' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('Ungültige Eingabe');
  });

  it('weist Anfragen ohne oder mit manipuliertem Cookie ab', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);

    // Signiertes Cookie hat die Form "<kontoId>.<zeit>.<signatur>". Wir tauschen Lenas Konto-ID gegen
    // Katrins und behalten Lenas Signatur – der Server muss das erkennen.
    const lenaValue = decodeURIComponent((await loginAs(app, 'lena')).split('=')[1] ?? '');
    const signature = lenaValue.slice(lenaValue.lastIndexOf('.') + 1);
    const katrinId = (await db.userAccount.findUniqueOrThrow({ where: { login: 'katrin' } })).id;
    const forged = `${SESSION_COOKIE}=${encodeURIComponent(`${katrinId}.${Date.now()}.${signature}`)}`;
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: forged } });
    expect(res.statusCode).toBe(401);
  });

  it('beendet die Sitzung beim Abmelden', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: await loginAs(app, 'lena') },
    });
    expect(res.statusCode).toBe(200);
    const cleared = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cleared?.value).toBe('');
  });
});
