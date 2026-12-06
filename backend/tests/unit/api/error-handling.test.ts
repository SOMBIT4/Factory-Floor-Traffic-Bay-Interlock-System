import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { HttpError } from '../../../src/api/http-errors.js';
import { errorHandler, notFoundHandler } from '../../../src/api/middleware/error-handling.js';
import { requestLogging, resolveRequestId } from '../../../src/api/middleware/request-logging.js';
import {
  DependencyUnavailableError,
  InvalidJunctionConfigurationError,
  JunctionAlreadyExistsError,
  JunctionNotFoundError,
} from '../../../src/application/errors.js';

/** Minimal app whose routes throw specific errors, wrapped in the real middleware chain. */
function appThrowing(error: unknown) {
  const app = express();
  app.use(requestLogging(pino({ level: 'silent' })));
  app.get('/boom', () => {
    throw error;
  });
  app.get('/async-boom', async () => {
    await Promise.resolve();
    throw error;
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('error envelope (API-011)', () => {
  it('hides unexpected errors behind a generic 500 without stack traces or internals', async () => {
    const internal = new Error('duplicate key value violates constraint "secret_table_pkey"');

    const response = await request(appThrowing(internal)).get('/boom');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        request_id: response.headers['x-request-id'] as string,
      },
    });
    expect(response.text).not.toContain('secret_table_pkey');
    expect(response.text).not.toContain('at ');
  });

  it('handles rejected promises from async handlers (Express 5)', async () => {
    const response = await request(appThrowing(new Error('async failure'))).get('/async-boom');

    expect(response.status).toBe(500);
    expect((response.body as { error: { code: string } }).error.code).toBe('INTERNAL_ERROR');
  });

  it.each([
    [new JunctionAlreadyExistsError('JUNCTION_X'), 409, 'JUNCTION_ALREADY_EXISTS'],
    [new JunctionNotFoundError('JUNCTION_X'), 404, 'JUNCTION_NOT_FOUND'],
    [new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'nope'), 415, 'UNSUPPORTED_MEDIA_TYPE'],
  ])('maps %o to %i %s', async (error, status, code) => {
    const response = await request(appThrowing(error)).get('/boom');

    expect(response.status).toBe(status);
    expect((response.body as { error: { code: string } }).error.code).toBe(code);
  });

  it('maps an unavailable database to 503 without exposing the underlying cause', async () => {
    const cause = new Error("Can't reach database server at db-host:5432");

    const response = await request(
      appThrowing(new DependencyUnavailableError('database', { cause })),
    ).get('/boom');

    expect(response.status).toBe(503);
    expect((response.body as { error: { code: string } }).error.code).toBe('SERVICE_UNAVAILABLE');
    expect(response.text).not.toContain('db-host');
  });

  it('includes field details for domain validation errors', async () => {
    const error = new InvalidJunctionConfigurationError([
      { path: 'timing.yellowMs', message: 'too short' },
    ]);

    const response = await request(appThrowing(error)).get('/boom');

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        details: [{ location: 'body', path: 'timing.yellowMs', message: 'too short' }],
      },
    });
  });

  it('answers unknown routes with a JSON 404', async () => {
    const response = await request(appThrowing(new Error('unused'))).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect((response.body as { error: { code: string } }).error.code).toBe('ROUTE_NOT_FOUND');
  });
});

describe('request ids', () => {
  it('echoes a safe incoming X-Request-Id in the header and the error body', async () => {
    const response = await request(appThrowing(new JunctionNotFoundError('J1')))
      .get('/boom')
      .set('X-Request-Id', 'client-req-42');

    expect(response.headers['x-request-id']).toBe('client-req-42');
    expect((response.body as { error: { request_id: string } }).error.request_id).toBe(
      'client-req-42',
    );
  });

  it.each([['has spaces and <script>'], ['x'.repeat(129)], ['']])(
    'replaces an unsafe incoming id (%s) with a generated UUID',
    (incoming) => {
      expect(resolveRequestId(incoming)).toMatch(/^[0-9a-f-]{36}$/);
    },
  );
});
