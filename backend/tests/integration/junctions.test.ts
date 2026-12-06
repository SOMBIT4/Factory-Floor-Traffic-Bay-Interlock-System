import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { ErrorResponseSchema } from '../../src/api/validators/common.schemas.js';
import {
  JunctionListResponseSchema,
  JunctionSnapshotSchema,
} from '../../src/api/validators/junction.schemas.js';
import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';

const { app, prisma, clock } = createTestApplication();

afterAll(async () => {
  await prisma.$disconnect();
});

function createJunction(body: unknown) {
  return request(app)
    .post('/api/junctions')
    .send(body as object);
}

async function persistedCounts(id: string) {
  const [junctions, states, audits] = await Promise.all([
    prisma.junction.count({ where: { id } }),
    prisma.junctionState.count({ where: { junctionId: id } }),
    prisma.auditLog.count({ where: { junctionId: id } }),
  ]);
  return { junctions, states, audits };
}

function errorCode(body: unknown): string {
  return ErrorResponseSchema.parse(body).error.code;
}

describe('POST /api/junctions (JUN-001, API-003)', () => {
  it('creates a junction with defaults in the fail-safe initial state', async () => {
    const id = uniqueJunctionId();

    const response = await createJunction({ junction_id: id, name: 'Loading Bay' }).set(
      'X-Request-Id',
      `create-${id}`,
    );

    expect(response.status).toBe(201);
    expect(response.headers.location).toBe(`/api/junctions/${id}`);
    const snapshot = JunctionSnapshotSchema.parse(response.body);
    expect(snapshot).toMatchObject({
      junction_id: id,
      name: 'Loading Bay',
      config: { yellow_ms: 5000, all_red_ms: 2000, min_green_ms: 10000, max_green_ms: 60000 },
      mode: 'AUTOMATIC',
      desired: {
        aspect: 'ALL_RED',
        signals: { NORTH: 'RED', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' },
      },
      actual: {
        aspect: 'UNKNOWN',
        signals: { NORTH: 'UNKNOWN', SOUTH: 'UNKNOWN', EAST: 'UNKNOWN', WEST: 'UNKNOWN' },
        since: null,
      },
      controller_status: 'UNKNOWN',
      // The first fail-safe command is issued at creation and awaits the controller's ACK.
      goal: { aspect: 'ALL_RED', source: 'INITIALIZATION' },
      pending_command: { target: 'ALL_RED' },
      sync_status: 'AWAITING_CONFIRMATION',
      fault_reason: null,
      revision: 1,
    });
  });

  it('persists the junction, its state and its audit records in one transaction', async () => {
    const id = uniqueJunctionId();

    const response = await createJunction({
      junction_id: id,
      name: 'Custom timing',
      config: { yellow_ms: 7000, all_red_ms: 3000, min_green_ms: 15000, max_green_ms: 90000 },
    }).set('X-Request-Id', `audit-${id}`);
    expect(response.status).toBe(201);

    const junction = await prisma.junction.findUniqueOrThrow({
      where: { id },
      include: { state: true, auditLogs: true },
    });
    expect(junction).toMatchObject({
      name: 'Custom timing',
      yellowMs: 7000,
      allRedMs: 3000,
      minGreenMs: 15000,
      maxGreenMs: 90000,
      state: {
        mode: 'AUTOMATIC',
        desiredAspect: 'ALL_RED',
        actualAspect: 'UNKNOWN',
        controllerStatus: 'UNKNOWN',
        syncStatus: 'AWAITING_CONFIRMATION',
        revision: 1,
      },
    });
    // JUNCTION_CREATED, then COMMAND_ISSUED for the initial ALL_RED (same request id).
    expect(junction.auditLogs.map((entry) => entry.eventType).sort()).toEqual([
      'COMMAND_ISSUED',
      'JUNCTION_CREATED',
    ]);
    expect(
      junction.auditLogs.find((entry) => entry.eventType === 'JUNCTION_CREATED'),
    ).toMatchObject({
      eventType: 'JUNCTION_CREATED',
      actor: 'api',
      mode: 'AUTOMATIC',
      requestId: `audit-${id}`,
      details: {
        name: 'Custom timing',
        timing: { yellowMs: 7000, allRedMs: 3000, minGreenMs: 15000, maxGreenMs: 90000 },
        initial_state: { desiredAspect: 'ALL_RED', actualAspect: 'UNKNOWN' },
      },
    });
  });

  it('rejects a duplicate id with 409 and leaves the original untouched', async () => {
    const id = uniqueJunctionId();
    await createJunction({ junction_id: id, name: 'Original' }).expect(201);

    const response = await createJunction({ junction_id: id, name: 'Impostor' });

    expect(response.status).toBe(409);
    expect(errorCode(response.body)).toBe('JUNCTION_ALREADY_EXISTS');
    expect(await persistedCounts(id)).toEqual({ junctions: 1, states: 1, audits: 2 });
    expect((await prisma.junction.findUniqueOrThrow({ where: { id } })).name).toBe('Original');
  });

  it.each([
    ['lowercase id', { junction_id: 'junction_x', name: 'X' }, 'junction_id'],
    ['id too long', { junction_id: 'J'.repeat(33), name: 'X' }, 'junction_id'],
    ['missing name', { name: undefined }, 'name'],
    ['blank name', { name: '   ' }, 'name'],
    ['yellow below 5000 ms', { config: { yellow_ms: 4999 } }, 'config.yellow_ms'],
    ['all-red below 2000 ms', { config: { all_red_ms: 1999 } }, 'config.all_red_ms'],
    ['fractional ms', { config: { min_green_ms: 10000.5 } }, 'config.min_green_ms'],
    ['string ms', { config: { yellow_ms: '6000' } }, 'config.yellow_ms'],
    [
      'max green below min green',
      { config: { min_green_ms: 30000, max_green_ms: 20000 } },
      'config.max_green_ms',
    ],
    ['unknown top-level field', { desired_state: 'NS_GREEN' }, '(root)'],
    ['unknown config field', { config: { green_ms: 1 } }, 'config'],
  ])('rejects %s with 400 and persists nothing', async (_label, override, path) => {
    const id = uniqueJunctionId();

    const response = await createJunction({ junction_id: id, name: 'Valid name', ...override });

    expect(response.status).toBe(400);
    const body = ErrorResponseSchema.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details?.map((detail) => detail.path)).toContain(path);
    expect(await persistedCounts(id)).toEqual({ junctions: 0, states: 0, audits: 0 });
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const response = await request(app)
      .post('/api/junctions')
      .set('Content-Type', 'application/json')
      .send('{"junction_id": "BROKEN",');

    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('INVALID_JSON');
  });

  it('rejects bodies over 16 KB with 413 PAYLOAD_TOO_LARGE', async () => {
    const response = await createJunction({ junction_id: 'BIG_BODY', name: 'x'.repeat(20_000) });

    expect(response.status).toBe(413);
    expect(errorCode(response.body)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects non-JSON bodies with 415', async () => {
    const response = await request(app)
      .post('/api/junctions')
      .set('Content-Type', 'text/plain')
      .send('junction_id=PLAIN');

    expect(response.status).toBe(415);
    expect(errorCode(response.body)).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects a missing body with 400', async () => {
    const response = await request(app).post('/api/junctions');

    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
  });
});

describe('GET /api/junctions (JUN-002, API-002)', () => {
  it('lists junctions ordered by id, including newly created ones', async () => {
    const second = uniqueJunctionId('TB');
    const first = uniqueJunctionId('TA');
    await createJunction({ junction_id: second, name: 'Second' }).expect(201);
    await createJunction({ junction_id: first, name: 'First' }).expect(201);

    const response = await request(app).get('/api/junctions');

    expect(response.status).toBe(200);
    const { junctions } = JunctionListResponseSchema.parse(response.body);
    const ids = junctions.map((junction) => junction.junction_id);
    // Byte order (COLLATE "C"), which is also JavaScript's default string sort for ASCII ids.
    expect(ids).toEqual([...ids].sort());
    expect(ids).toEqual(expect.arrayContaining([first, second]));
    expect(junctions.find((junction) => junction.junction_id === first)).toMatchObject({
      name: 'First',
      mode: 'AUTOMATIC',
      desired_aspect: 'ALL_RED',
      actual_aspect: 'UNKNOWN',
    });
  });
});

describe('GET /api/junctions/:junctionId (JUN-002, API-004)', () => {
  it('returns the snapshot of an existing junction', async () => {
    const id = uniqueJunctionId();
    await createJunction({ junction_id: id, name: 'Snapshot' }).expect(201);

    const response = await request(app).get(`/api/junctions/${id}`);

    expect(response.status).toBe(200);
    const snapshot = JunctionSnapshotSchema.parse(response.body);
    expect(snapshot.junction_id).toBe(id);
    // server_time comes from the application clock (the one the scheduler uses), not the wall clock.
    expect(snapshot.server_time).toBe(clock.now().toISOString());
  });

  it('returns 404 JUNCTION_NOT_FOUND for an unknown junction', async () => {
    const response = await request(app).get(`/api/junctions/${uniqueJunctionId('MISSING')}`);

    expect(response.status).toBe(404);
    expect(errorCode(response.body)).toBe('JUNCTION_NOT_FOUND');
  });

  it('returns 400 for a malformed junction id', async () => {
    const response = await request(app).get('/api/junctions/not-valid!');

    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(response.body).error.details?.[0]).toMatchObject({
      location: 'params',
      path: 'junctionId',
    });
  });
});

describe('unknown routes', () => {
  it.each([
    ['get', '/api/unknown'],
    ['delete', '/api/junctions/JUNCTION_A'],
    ['put', '/api/junctions'],
  ] as const)('%s %s returns a JSON 404', async (method, path) => {
    const response = await request(app)[method](path);

    expect(response.status).toBe(404);
    expect(errorCode(response.body)).toBe('ROUTE_NOT_FOUND');
  });
});
