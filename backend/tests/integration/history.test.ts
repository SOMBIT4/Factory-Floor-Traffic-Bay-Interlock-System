import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorResponseSchema } from '../../src/api/validators/common.schemas.js';
import { HistoryResponseSchema } from '../../src/api/validators/history.schemas.js';
import { createTestApplication } from '../support/test-app.js';
import { createTestJunction, postTelemetry, telemetry } from '../support/telemetry.js';

const { app, prisma } = createTestApplication();
let junctionId: string;

/** JUNCTION_CREATED + COMMAND_ISSUED (initial ALL_RED), then 3 arrivals (NORTH, EAST, NORTH) and 1 clearance (NORTH). */
beforeAll(async () => {
  junctionId = await createTestJunction(app, 'HIST');
  await postTelemetry(app, telemetry(junctionId, { vehicle_id: 'A' })).expect(200);
  await postTelemetry(app, telemetry(junctionId, { vehicle_id: 'B', direction: 'EAST' })).expect(
    200,
  );
  await postTelemetry(app, telemetry(junctionId, { vehicle_id: 'C' })).expect(200);
  await postTelemetry(
    app,
    telemetry(junctionId, { vehicle_id: 'A', event_type: 'VEHICLE_CLEARED', sequence_no: 2 }),
  ).expect(200);
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function history(query = '') {
  const response = await request(app).get(`/api/junctions/${junctionId}/history${query}`);
  expect(response.status).toBe(200);
  return HistoryResponseSchema.parse(response.body);
}

describe('GET /api/junctions/:id/history (AUD-001, API-008)', () => {
  it('returns every entry newest first with its reason', async () => {
    const page = await history();

    expect(page.entries.map((entry) => entry.event_type)).toEqual([
      'VEHICLE_CLEARED',
      'VEHICLE_ARRIVED',
      'VEHICLE_ARRIVED',
      'VEHICLE_ARRIVED',
      'COMMAND_ISSUED',
      'JUNCTION_CREATED',
    ]);
    const ids = page.entries.map((entry) => BigInt(entry.id));
    expect(ids).toEqual([...ids].sort((a, b) => (a > b ? -1 : 1)));
    expect(page.entries[0]).toMatchObject({
      actor: 'telemetry',
      direction: 'NORTH',
      mode: 'AUTOMATIC',
      details: { vehicle_id: 'A', outcome: 'CLEARANCE_RECORDED' },
    });
    expect(page.next_cursor).toBeNull();
  });

  it('filters by event type, direction and mode (AUD-002)', async () => {
    expect((await history('?event_type=VEHICLE_ARRIVED')).entries).toHaveLength(3);
    expect((await history('?event_type=VEHICLE_CLEARED,JUNCTION_CREATED')).entries).toHaveLength(2);
    expect(
      (await history('?direction=EAST')).entries.map((entry) => entry.details.vehicle_id),
    ).toEqual(['B']);
    expect((await history('?mode=AUTOMATIC')).entries).toHaveLength(6);
    expect((await history('?mode=DEGRADED')).entries).toEqual([]);
  });

  it('paginates with a keyset cursor without gaps or repeats (AUD-005)', async () => {
    const all = (await history()).entries.map((entry) => entry.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const page = await history(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.entries.map((entry) => entry.id));
      cursor = page.next_cursor;
      pages += 1;
    } while (cursor !== null && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toEqual(all);
  });

  it('filters by time range (from inclusive, to exclusive)', async () => {
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const past = new Date(Date.now() - 3_600_000).toISOString();

    expect((await history(`?from=${future}`)).entries).toEqual([]);
    expect((await history(`?from=${past}&to=${future}`)).entries).toHaveLength(6);
  });

  it('returns 404 for an unknown junction', async () => {
    const response = await request(app).get('/api/junctions/NO_SUCH_HISTORY/history');

    expect(response.status).toBe(404);
    expect(ErrorResponseSchema.parse(response.body).error.code).toBe('JUNCTION_NOT_FOUND');
  });

  it.each([
    ['limit 0', '?limit=0', 'limit'],
    ['limit above 200', '?limit=201', 'limit'],
    ['malformed cursor', '?cursor=abc', 'cursor'],
    ['lowercase event type', '?event_type=vehicle_arrived', 'event_type.0'],
    ['unknown direction', '?direction=UP', 'direction'],
    ['to before from', '?from=2026-12-06T10:00:00Z&to=2026-12-06T09:00:00Z', 'to'],
    ['repeated parameter', '?direction=NORTH&direction=EAST', 'direction'],
    ['unknown parameter', '?sort=asc', '(root)'],
  ])('rejects %s with 400', async (_label, query, path) => {
    const response = await request(app).get(`/api/junctions/${junctionId}/history${query}`);

    expect(response.status).toBe(400);
    const error = ErrorResponseSchema.parse(response.body).error;
    expect(error.details?.[0]).toMatchObject({ location: 'query', path });
  });
});
