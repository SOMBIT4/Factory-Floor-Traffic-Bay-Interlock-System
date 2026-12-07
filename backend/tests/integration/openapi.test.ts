import { readFileSync } from 'node:fs';

import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { buildOpenApiDocument } from '../../src/documentation/openapi.js';
import { createTestApplication } from '../support/test-app.js';

interface OpenApiDocument {
  openapi: string;
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

describe('OpenAPI / Swagger (API-009)', () => {
  const { app, prisma } = createTestApplication();

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('serves the document at /api-docs.json with exactly the implemented endpoints', async () => {
    const response = await request(app).get('/api-docs.json');

    expect(response.status).toBe(200);
    const document = response.body as OpenApiDocument;
    expect(document.openapi).toBe('3.1.0');
    expect(
      Object.entries(document.paths).flatMap(([path, operations]) =>
        Object.keys(operations).map((method) => `${method.toUpperCase()} ${path}`),
      ),
    ).toEqual([
      'GET /api/health',
      'GET /api/junctions',
      'POST /api/junctions',
      'GET /api/junctions/{junctionId}',
      'GET /api/junctions/{junctionId}/history',
      'POST /api/telemetry/events',
      'POST /api/controller/ack',
      'GET /api/controller/simulator/{junctionId}',
      'PUT /api/controller/simulator/{junctionId}',
      'POST /api/junctions/{junctionId}/commands',
    ]);
  });

  it('documents request and response schemas generated from the Zod validators', async () => {
    const document = (await request(app).get('/api-docs.json')).body as OpenApiDocument;

    expect(Object.keys(document.components.schemas)).toEqual(
      expect.arrayContaining([
        'CreateJunctionRequest',
        'JunctionConfigInput',
        'JunctionSnapshot',
        'JunctionListResponse',
        'ErrorResponse',
        'HealthResponse',
      ]),
    );
    expect(document.components.schemas.JunctionConfigInput).toMatchObject({
      properties: {
        yellow_ms: { type: 'integer', minimum: 5000, default: 5000 },
        all_red_ms: { type: 'integer', minimum: 2000, default: 2000 },
      },
      additionalProperties: false,
    });
    expect(document.paths['/api/junctions']?.post).toMatchObject({
      responses: { 201: {}, 400: {}, 409: {}, 413: {}, 415: {} },
    });
  });

  it('serves Swagger UI at /api-docs', async () => {
    const response = await request(app).get('/api-docs/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('swagger-ui');
  });

  it('keeps the exported docs/api/openapi.json in sync (run npm run openapi:export)', () => {
    const exported: unknown = JSON.parse(
      readFileSync(new URL('../../../docs/api/openapi.json', import.meta.url), 'utf8'),
    );

    expect(exported).toEqual(JSON.parse(JSON.stringify(buildOpenApiDocument())));
  });
});
