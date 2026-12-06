import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { ErrorResponseSchema } from '../../src/api/validators/common.schemas.js';
import {
  JunctionListResponseSchema,
  JunctionSnapshotSchema,
} from '../../src/api/validators/junction.schemas.js';
import { TelemetryEventResponseSchema } from '../../src/api/validators/telemetry.schemas.js';
import { createTestApplication } from '../support/test-app.js';
import { createTestJunction, postTelemetry, telemetry } from '../support/telemetry.js';

const { app, prisma } = createTestApplication();

afterAll(async () => {
  await prisma.$disconnect();
});

async function snapshot(junctionId: string) {
  const response = await request(app).get(`/api/junctions/${junctionId}`).expect(200);
  return JunctionSnapshotSchema.parse(response.body);
}

async function counts(junctionId: string) {
  const [events, audits] = await Promise.all([
    prisma.telemetryEvent.count({ where: { junctionId } }),
    prisma.auditLog.count({ where: { junctionId, actor: 'telemetry' } }),
  ]);
  return { events, audits };
}

function code(body: unknown): string {
  return ErrorResponseSchema.parse(body).error.code;
}

describe('POST /api/telemetry/events (TEL-001, API-005)', () => {
  it('records an arrival: event, vehicle, queue and audit committed together (TEL-013)', async () => {
    const junctionId = await createTestJunction(app);
    const body = telemetry(junctionId, { vehicle_id: 'TRUCK-9', vehicle_type: 'TRUCK' });

    const response = await postTelemetry(app, body).set('X-Request-Id', `tel-${junctionId}`);

    expect(response.status).toBe(200);
    const result = TelemetryEventResponseSchema.parse(response.body);
    expect(result).toMatchObject({
      event_id: body.event_id,
      junction_id: junctionId,
      vehicle_id: 'TRUCK-9',
      outcome: 'ARRIVAL_RECORDED',
      duplicate: false,
    });

    const event = await prisma.telemetryEvent.findUniqueOrThrow({
      where: { eventId: body.event_id },
    });
    expect(event).toMatchObject({ outcome: 'ARRIVAL_RECORDED', sequenceNo: 1n });
    expect(event.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await prisma.vehicle.findUniqueOrThrow({
        where: { junctionId_vehicleId: { junctionId, vehicleId: 'TRUCK-9' } },
      }),
    ).toMatchObject({ status: 'ACTIVE', direction: 'NORTH', arrivedAt: event.receivedAt });
    expect(
      await prisma.auditLog.findMany({ where: { junctionId, actor: 'telemetry' } }),
    ).toMatchObject([
      {
        eventType: 'VEHICLE_ARRIVED',
        direction: 'NORTH',
        mode: 'AUTOMATIC',
        requestId: `tel-${junctionId}`,
        details: { event_id: body.event_id, vehicle_id: 'TRUCK-9', outcome: 'ARRIVAL_RECORDED' },
      },
    ]);

    const { queues } = await snapshot(junctionId);
    expect(queues.NORTH).toEqual({
      count: 1,
      emergency_count: 0,
      oldest_arrival_at: event.receivedAt.toISOString(),
    });
    expect(queues.SOUTH.count + queues.EAST.count + queues.WEST.count).toBe(0);
  });

  it('replays an identical resend as a duplicate without applying it twice (TEL-006)', async () => {
    const junctionId = await createTestJunction(app);
    const body = telemetry(junctionId);
    const first = await postTelemetry(app, body).expect(200);

    const again = await postTelemetry(app, body).expect(200);

    expect(again.body).toEqual({ ...(first.body as object), duplicate: true });
    expect(await counts(junctionId)).toEqual({ events: 1, audits: 1 });
    expect((await snapshot(junctionId)).queues.NORTH.count).toBe(1);
  });

  it('rejects the same event_id with a different payload (TEL-010)', async () => {
    const junctionId = await createTestJunction(app);
    const body = telemetry(junctionId);
    await postTelemetry(app, body).expect(200);

    const response = await postTelemetry(app, { ...body, direction: 'SOUTH' });

    expect(response.status).toBe(409);
    expect(code(response.body)).toBe('EVENT_ID_CONFLICT');
    expect(await counts(junctionId)).toEqual({ events: 1, audits: 1 });
  });

  it('clears an arrival and the queue returns to zero', async () => {
    const junctionId = await createTestJunction(app);
    await postTelemetry(app, telemetry(junctionId)).expect(200);

    const response = await postTelemetry(
      app,
      telemetry(junctionId, { event_type: 'VEHICLE_CLEARED', sequence_no: 2 }),
    ).expect(200);

    expect((response.body as { outcome: string }).outcome).toBe('CLEARANCE_RECORDED');
    expect((await snapshot(junctionId)).queues.NORTH).toEqual({
      count: 0,
      emergency_count: 0,
      oldest_arrival_at: null,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { junctionId, eventType: 'VEHICLE_CLEARED' },
    });
    expect(audit.details).toHaveProperty('waited_ms');
  });

  it('handles out-of-order delivery: clear first, then the late arrival is stale (TEL-007)', async () => {
    const junctionId = await createTestJunction(app);

    const clear = await postTelemetry(
      app,
      telemetry(junctionId, { event_type: 'VEHICLE_CLEARED', sequence_no: 2 }),
    ).expect(200);
    const lateArrival = await postTelemetry(app, telemetry(junctionId, { sequence_no: 1 })).expect(
      200,
    );

    expect((clear.body as { outcome: string }).outcome).toBe('CLEARED_WITHOUT_ARRIVAL');
    expect((lateArrival.body as { outcome: string }).outcome).toBe('IGNORED_STALE');
    expect((await snapshot(junctionId)).queues.NORTH.count).toBe(0);
    expect(
      (
        await prisma.auditLog.findMany({
          where: { junctionId, actor: 'telemetry' },
          orderBy: { id: 'asc' },
        })
      ).map((entry) => entry.eventType),
    ).toEqual(['VEHICLE_CLEARED_WITHOUT_ARRIVAL', 'TELEMETRY_IGNORED_STALE']);
  });

  it('reports ALREADY_ACTIVE and ALREADY_CLEARED without changing the queue (TEL-012)', async () => {
    const junctionId = await createTestJunction(app);
    await postTelemetry(app, telemetry(junctionId)).expect(200);

    const repeatArrival = await postTelemetry(app, telemetry(junctionId, { sequence_no: 2 }));
    expect((repeatArrival.body as { outcome: string }).outcome).toBe('ALREADY_ACTIVE');
    expect((await snapshot(junctionId)).queues.NORTH.count).toBe(1);

    await postTelemetry(
      app,
      telemetry(junctionId, { event_type: 'VEHICLE_CLEARED', sequence_no: 3 }),
    );
    const repeatClear = await postTelemetry(
      app,
      telemetry(junctionId, { event_type: 'VEHICLE_CLEARED', sequence_no: 4 }),
    );
    expect((repeatClear.body as { outcome: string }).outcome).toBe('ALREADY_CLEARED');
    expect((await snapshot(junctionId)).queues.NORTH.count).toBe(0);
  });

  it('rejects an arrival on another approach while active, and replays that 409 (TEL-012)', async () => {
    const junctionId = await createTestJunction(app);
    await postTelemetry(app, telemetry(junctionId)).expect(200);
    const conflicting = telemetry(junctionId, { sequence_no: 2, direction: 'EAST' });

    const first = await postTelemetry(app, conflicting);
    const replay = await postTelemetry(app, conflicting);

    for (const response of [first, replay]) {
      expect(response.status).toBe(409);
      expect(code(response.body)).toBe('VEHICLE_STATE_CONFLICT');
    }
    expect(ErrorResponseSchema.parse(replay.body).error.message).toContain('replayed');
    const { queues } = await snapshot(junctionId);
    expect([queues.NORTH.count, queues.EAST.count]).toEqual([1, 0]);
    expect(await counts(junctionId)).toEqual({ events: 2, audits: 2 });
  });

  it('counts emergency vehicles separately in the queue', async () => {
    const junctionId = await createTestJunction(app);
    await postTelemetry(
      app,
      telemetry(junctionId, { vehicle_id: 'AMB-1', vehicle_type: 'EMERGENCY', direction: 'WEST' }),
    );
    await postTelemetry(app, telemetry(junctionId, { vehicle_id: 'FL-2', direction: 'WEST' }));

    expect((await snapshot(junctionId)).queues.WEST).toMatchObject({
      count: 2,
      emergency_count: 1,
    });
    const list = JunctionListResponseSchema.parse((await request(app).get('/api/junctions')).body);
    expect(
      list.junctions.find((junction) => junction.junction_id === junctionId)?.queued_vehicles,
    ).toBe(2);
  });

  it('returns 404 for an unknown junction and stores nothing', async () => {
    const body = telemetry('NO_SUCH_JUNCTION_X');

    const response = await postTelemetry(app, body);

    expect(response.status).toBe(404);
    expect(code(response.body)).toBe('JUNCTION_NOT_FOUND');
    expect(await prisma.telemetryEvent.count({ where: { eventId: body.event_id } })).toBe(0);
  });

  it.each([
    ['AGV vehicle type', { vehicle_type: 'AGV' }, 'vehicle_type'],
    ['unknown event type', { event_type: 'VEHICLE_PARKED' }, 'event_type'],
    ['invalid direction', { direction: 'UP' }, 'direction'],
    ['negative sequence', { sequence_no: -1 }, 'sequence_no'],
    ['fractional sequence', { sequence_no: 1.5 }, 'sequence_no'],
    ['sequence beyond 2^53', { sequence_no: 2 ** 53 }, 'sequence_no'],
    ['unsafe event_id', { event_id: 'evt with spaces' }, 'event_id'],
    ['non-ISO timestamp', { timestamp: 'yesterday' }, 'timestamp'],
    [
      'timestamp > 60 s in the future',
      { timestamp: new Date(Date.now() + 120_000).toISOString() },
      'timestamp',
    ],
    ['unknown field', { speed_kmh: 12 }, '(root)'],
  ])('rejects %s with 400 and stores nothing (TEL-005)', async (_label, override, path) => {
    const junctionId = await createTestJunction(app);
    const body = { ...telemetry(junctionId), ...override };

    const response = await postTelemetry(app, body);

    expect(response.status).toBe(400);
    const error = ErrorResponseSchema.parse(response.body).error;
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details?.map((detail) => detail.path)).toContain(path);
    expect(await counts(junctionId)).toEqual({ events: 0, audits: 0 });
  });

  it('rejects a body with a missing field', async () => {
    const junctionId = await createTestJunction(app);
    // JSON.stringify drops undefined, so vehicle_id is absent from the request body.
    const body = { ...telemetry(junctionId), vehicle_id: undefined };

    const response = await postTelemetry(app, body);

    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(response.body).error.details?.[0]?.path).toBe('vehicle_id');
  });
});

describe('telemetry_events is append-only', () => {
  it.each([
    ['UPDATE', `UPDATE telemetry_events SET outcome = 'IGNORED_STALE' WHERE junction_id = $1`],
    ['DELETE', 'DELETE FROM telemetry_events WHERE junction_id = $1'],
  ])('rejects %s', async (operation, sql) => {
    const junctionId = await createTestJunction(app);
    await postTelemetry(app, telemetry(junctionId)).expect(200);

    await expect(prisma.$executeRawUnsafe(sql, junctionId)).rejects.toThrow(
      new RegExp(`telemetry_events is append-only: ${operation} is not allowed`),
    );
    expect(await prisma.telemetryEvent.count({ where: { junctionId } })).toBe(1);
  });
});
