import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { apiFetch, ApiError, API_BASE_URL } from '@/lib/api/client';
import { getHealth, listJunctions } from '@/lib/api/endpoints';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SUMMARY = {
  junction_id: 'JUNCTION_A',
  name: 'Junction A',
  mode: 'AUTOMATIC',
  desired_aspect: 'ALL_RED',
  actual_aspect: 'ALL_RED',
  controller_status: 'ONLINE',
  sync_status: 'IN_SYNC',
  queued_vehicles: 3,
  updated_at: '2026-12-07T01:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch', () => {
  it('calls the configured backend and returns the parsed body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { junctions: [SUMMARY] }));
    vi.stubGlobal('fetch', fetchMock);

    const junctions = await listJunctions();

    expect(API_BASE_URL).toBe('http://api.test');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://api.test/api/junctions',
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
    expect(junctions).toEqual([SUMMARY]);
  });

  it('turns the error envelope into a typed ApiError with code, details and request id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(400, {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed',
            details: [{ location: 'body', path: 'config.yellow_ms', message: 'too small' }],
            request_id: 'req-1',
          },
        }),
      ),
    );

    const error = await apiFetch('/api/junctions', z.object({}), {
      method: 'POST',
      body: {},
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      kind: 'http',
      status: 400,
      code: 'VALIDATION_ERROR',
      requestId: 'req-1',
      details: [{ path: 'config.yellow_ms', message: 'too small' }],
    });
  });

  it('reports an unreachable backend without an HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const error = await listJunctions().catch((caught: unknown) => caught);

    expect(error).toMatchObject({ kind: 'unreachable', code: 'UNREACHABLE', status: undefined });
    expect((error as Error).message).toContain('http://api.test');
  });

  it('rejects a success response that does not match the contract', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(200, { junctions: [{ ...SUMMARY, mode: 'TURBO' }] })),
    );

    await expect(listJunctions()).rejects.toMatchObject({
      kind: 'contract',
      code: 'UNEXPECTED_RESPONSE',
    });
  });

  it('rejects an error status without the envelope as a contract error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad gateway', { status: 502 })));

    await expect(listJunctions()).rejects.toMatchObject({ kind: 'contract', status: 502 });
  });

  it('reads the 503 health body (database down) instead of failing', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(503, { status: 'unavailable', checks: { database: 'down' } }),
        ),
    );

    await expect(getHealth()).resolves.toEqual({
      status: 'unavailable',
      checks: { database: 'down' },
    });
  });
});
