import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import { serializeRequestForLog } from '../src/app.ts';

describe('Request-Log', () => {
  it('enthält weder IP-Adresse noch Query-Parameter', () => {
    const request = {
      method: 'GET',
      url: '/api/trips?email=lena@example.org',
      ip: '203.0.113.7',
      hostname: 'example.org',
    } as unknown as FastifyRequest;

    const logged = serializeRequestForLog(request);

    expect(logged).toEqual({ method: 'GET', url: '/api/trips' });
    expect(JSON.stringify(logged)).not.toMatch(/203\.0\.113\.7|lena@/);
  });
});
