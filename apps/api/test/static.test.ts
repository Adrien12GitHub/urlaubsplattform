import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { testApp, testDb } from './helpers.ts';

let db: Db;
let app: FastifyInstance;
let webDistDir: string;

beforeAll(async () => {
  webDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-dist-'));
  fs.mkdirSync(path.join(webDistDir, 'assets'));
  fs.writeFileSync(path.join(webDistDir, 'index.html'), '<!doctype html><title>App</title>');
  fs.writeFileSync(path.join(webDistDir, 'assets', 'app.js'), 'console.log(1)');
  db = testDb();
  app = await testApp(db, { webDistDir });
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
  fs.rmSync(webDistDir, { recursive: true, force: true });
});

describe('Ausliefern des Frontends', () => {
  it('liefert vorhandene Dateien aus', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('javascript');
  });

  it('liefert index.html für Seitenaufrufe des Client-Routings', async () => {
    const res = await app.inject({ method: 'GET', url: '/reisen/2041', headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>App</title>');
  });

  it('schickt Schutz-Header mit, HSTS nur bei https', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { accept: 'text/html' } });
    expect(res.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'same-origin',
    });
    expect(res.headers['strict-transport-security']).toBeUndefined();
    const live = await testApp(db, { secureCookies: true });
    expect((await live.inject('/api/health')).headers['strict-transport-security']).toMatch(/max-age/);
    await live.close();
  });

  it('antwortet für fehlende Dateien mit 404 statt mit HTML', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/veraltet.js', headers: { accept: '*/*' } });
    expect(res.statusCode).toBe(404);
  });

  it('liefert für unbekannte API-Pfade JSON-404, auch bei Browser-Anfragen', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/unbekannt', headers: { accept: 'text/html' } });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'Nicht gefunden' });
  });
});
