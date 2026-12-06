import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApplication } from '../support/test-app.js';
import { createTestJunction, telemetry, type TelemetryBody } from '../support/telemetry.js';

/**
 * CON-001, CON-003, CON-007, TEL-008, TEL-011: real parallel HTTP requests against a listening
 * server with a real connection pool. The executor serialises each junction; unique
 * constraints and the conditional vehicle update back it up.
 */
const { app, prisma } = createTestApplication();
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  await prisma.$disconnect();
});

async function send(body: TelemetryBody) {
  const response = await fetch(`${baseUrl}/api/telemetry/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

async function activeCount(junctionId: string) {
  return prisma.vehicle.count({ where: { junctionId, status: 'ACTIVE' } });
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

describe('concurrent telemetry ingestion', () => {
  it('10 simultaneous copies of one event: applied once, 9 duplicates (TEL-011)', async () => {
    const junctionId = await createTestJunction(app, 'CDUP');
    const event = telemetry(junctionId);

    const responses = await Promise.all(Array.from({ length: 10 }, () => send(event)));

    expect(responses.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(responses.filter((r) => r.body.duplicate === false)).toHaveLength(1);
    expect(responses.filter((r) => r.body.duplicate === true)).toHaveLength(9);
    expect(await prisma.telemetryEvent.count({ where: { junctionId } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { junctionId, actor: 'telemetry' } })).toBe(1);
    expect(await activeCount(junctionId)).toBe(1);
  });

  it('10 simultaneous different payloads with one event_id: one wins, the rest are 409', async () => {
    const junctionId = await createTestJunction(app, 'CCON');
    const base = telemetry(junctionId);

    const responses = await Promise.all(
      (
        [
          'NORTH',
          'SOUTH',
          'EAST',
          'WEST',
          'NORTH',
          'SOUTH',
          'EAST',
          'WEST',
          'NORTH',
          'SOUTH',
        ] as const
      ).map((direction, i) => send({ ...base, direction, sequence_no: i + 1 })),
    );

    const ok = responses.filter((r) => r.status === 200);
    const conflicts = responses.filter((r) => r.status === 409);
    // Identical payloads (same direction AND sequence) cannot occur here, so exactly one wins.
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(9);
    expect(
      conflicts.every((r) => (r.body.error as { code: string }).code === 'EVENT_ID_CONFLICT'),
    ).toBe(true);
    expect(await prisma.telemetryEvent.count({ where: { junctionId } })).toBe(1);
  });

  it('50 vehicles arriving at once are all counted', async () => {
    const junctionId = await createTestJunction(app, 'C50');

    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        send(
          telemetry(junctionId, {
            vehicle_id: `V${String(i)}`,
            direction: (['NORTH', 'EAST'] as const)[i % 2],
          }),
        ),
      ),
    );

    expect(responses.every((r) => r.status === 200 && r.body.outcome === 'ARRIVAL_RECORDED')).toBe(
      true,
    );
    expect(await activeCount(junctionId)).toBe(50);
    expect(
      await prisma.vehicle.count({ where: { junctionId, direction: 'NORTH', status: 'ACTIVE' } }),
    ).toBe(25);
  });

  it('arrivals and clearances in random parallel order end with an empty queue (TEL-008, CON-001)', async () => {
    const junctionId = await createTestJunction(app, 'CMIX');
    const events = Array.from({ length: 30 }, (_, i) => [
      telemetry(junctionId, { vehicle_id: `M${String(i)}`, sequence_no: 1 }),
      telemetry(junctionId, {
        vehicle_id: `M${String(i)}`,
        sequence_no: 2,
        event_type: 'VEHICLE_CLEARED',
      }),
    ]).flat();

    // Sample the queue while the burst is in flight: it must never be negative.
    const samples: number[] = [];
    const sampler = (async () => {
      for (let i = 0; i < 10; i++) samples.push(await activeCount(junctionId));
    })();
    const responses = await Promise.all(shuffle(events).map((event) => send(event)));
    await sampler;

    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect(await activeCount(junctionId)).toBe(0);
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(0);
    expect(await prisma.vehicle.count({ where: { junctionId } })).toBe(30);
  });

  it('one vehicle bombarded with out-of-order sequence numbers ends in its highest-sequence state', async () => {
    const junctionId = await createTestJunction(app, 'CSEQ');
    // Sequence 1..20 alternating arrive/clear: 20 is a clearance, so the vehicle ends CLEARED.
    const events = Array.from({ length: 20 }, (_, i) =>
      telemetry(junctionId, {
        vehicle_id: 'BUSY-1',
        sequence_no: i + 1,
        event_type: i % 2 === 0 ? 'VEHICLE_ARRIVED' : 'VEHICLE_CLEARED',
      }),
    );

    const responses = await Promise.all(shuffle(events).map((event) => send(event)));

    expect(responses.every((r) => r.status === 200)).toBe(true);
    const vehicle = await prisma.vehicle.findUniqueOrThrow({
      where: { junctionId_vehicleId: { junctionId, vehicleId: 'BUSY-1' } },
    });
    expect(vehicle).toMatchObject({ status: 'CLEARED', lastSequenceNo: 20n });
    expect(await prisma.telemetryEvent.count({ where: { junctionId } })).toBe(20);
  });

  it('two junctions under load do not affect each other (CON-003, JUN-004)', async () => {
    const [left, right] = await Promise.all([
      createTestJunction(app, 'CISO'),
      createTestJunction(app, 'CISO'),
    ]);

    const burst = (junctionId: string, count: number) =>
      Array.from({ length: count }, (_, i) =>
        send(telemetry(junctionId, { vehicle_id: `X${String(i)}` })),
      );
    const responses = await Promise.all([...burst(left, 25), ...burst(right, 15)]);

    expect(responses.every((r) => r.status === 200)).toBe(true);
    expect([await activeCount(left), await activeCount(right)]).toEqual([25, 15]);
  });
});
