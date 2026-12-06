import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestApplication } from '../support/test-app.js';

describe('GET /api/health (API-001)', () => {
  const application = createTestApplication();
  // Nothing listens on port 1, so every connection attempt is refused immediately.
  const unreachable = createTestApplication({
    DATABASE_URL: 'postgresql://factory:unused@127.0.0.1:1/unreachable_test',
  });

  afterAll(async () => {
    await Promise.all([application.prisma.$disconnect(), unreachable.prisma.$disconnect()]);
  });

  it('returns 200 with the database up', async () => {
    const response = await request(application.app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ status: 'ok', checks: { database: 'up' } });
  });

  it('returns 503 when the database is unreachable', async () => {
    const response = await request(unreachable.app).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: 'unavailable', checks: { database: 'down' } });
  });

  it.each([
    ['GET', '/api/junctions'],
    ['GET', '/api/junctions/JUNCTION_A'],
    ['POST', '/api/junctions'],
  ] as const)(
    '%s %s returns 503 SERVICE_UNAVAILABLE when the database is unreachable',
    async (method, path) => {
      const call = request(unreachable.app)[method === 'GET' ? 'get' : 'post'](path);
      const response =
        method === 'POST'
          ? await call.send({ junction_id: 'DOWN_TEST', name: 'Down' })
          : await call;

      expect(response.status).toBe(503);
      expect(response.body).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
      expect(response.text).not.toContain('127.0.0.1');
    },
  );

  it('does not advertise the framework and sets security headers', async () => {
    const response = await request(application.app).get('/api/health');

    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('assigns a request id to every response', async () => {
    const response = await request(application.app).get('/api/health');

    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('allows the operator console origin via CORS and no other', async () => {
    const allowed = await request(application.app)
      .get('/api/health')
      .set('Origin', 'http://localhost:3000');
    const denied = await request(application.app)
      .get('/api/health')
      .set('Origin', 'http://evil.example');

    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
