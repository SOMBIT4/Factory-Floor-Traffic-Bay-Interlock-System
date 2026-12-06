import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { JunctionSnapshotSchema } from '../../src/api/validators/junction.schemas.js';
import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';
import { postTelemetry, telemetry, type TelemetryBody } from '../support/telemetry.js';

/**
 * SCH-001/005 end to end: telemetry over HTTP changes queues, the scheduler sets goals, and the
 * state machine drives the (simulated) controller through clearance. Virtual time.
 */
const application = createTestApplication();
const { app, prisma, timers } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

async function readyJunction(prefix: string): Promise<string> {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  await timers.advance(250); // initial ALL_RED confirmed
  return id;
}

async function snapshot(id: string) {
  return JunctionSnapshotSchema.parse(
    (await request(app).get(`/api/junctions/${id}`).expect(200)).body,
  );
}

let vehicleSeq = 0;
async function arrive(id: string, overrides: Partial<TelemetryBody>) {
  const body = telemetry(id, { vehicle_id: `V${String(vehicleSeq++)}`, ...overrides });
  await postTelemetry(app, body).expect(200);
  await timers.advance(0); // the queue change wakes the scheduler
  return body;
}

async function clear(id: string, arrival: TelemetryBody) {
  await postTelemetry(app, {
    ...telemetry(id, { vehicle_id: arrival.vehicle_id, direction: arrival.direction }),
    event_type: 'VEHICLE_CLEARED',
    sequence_no: arrival.sequence_no + 1,
  }).expect(200);
  await timers.advance(0);
}

async function scheduledGoals(id: string) {
  const rows = await prisma.auditLog.findMany({
    where: { junctionId: id, eventType: 'GOAL_CHANGED', actor: 'scheduler' },
    orderBy: { id: 'asc' },
  });
  return rows.map((row) => {
    const details = row.details as { to: string; reason: string };
    return `${details.reason}->${details.to}`;
  });
}

/** Junction with EW green confirmed for a waiting forklift; returns the time EW was confirmed. */
async function ewGreen(prefix: string) {
  const id = await readyJunction(prefix);
  const forklift = await arrive(id, { direction: 'EAST', vehicle_type: 'FORKLIFT' });
  await timers.advance(2_500); // all-red hold, EW_GREEN issued and confirmed
  const state = await snapshot(id);
  expect(state.actual.aspect).toBe('EW_GREEN');
  return { id, forklift, greenAt: Date.parse(state.actual.since ?? '') };
}

describe('scheduler drives the signals (SCH-001, SCH-005)', () => {
  it('first demand at an all-red junction gets the green (INITIAL_DEMAND)', async () => {
    const { id } = await ewGreen('S1');

    expect(await scheduledGoals(id)).toEqual(['INITIAL_DEMAND->EW_GREEN']);
    const entry = await prisma.auditLog.findFirstOrThrow({
      where: { junctionId: id, eventType: 'GOAL_CHANGED', actor: 'scheduler' },
    });
    expect(entry.details).toMatchObject({
      source: 'SCHEDULER',
      details: { scheduling: { EW: { count: 1, score: 30 }, NS: { count: 0 } } },
    });
  });

  it('holds MIN_GREEN, then switches on a score lead (SCORE_ADVANTAGE)', async () => {
    const { id } = await ewGreen('S2');
    for (let i = 0; i < 3; i++) await arrive(id, { direction: 'NORTH', vehicle_type: 'TRUCK' });

    await timers.advance(9_000); // EW green ~9.x s: still within MIN_GREEN
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN');

    await timers.advance(9_000); // switch at 10 s, then EW_YELLOW 5 s + ALL_RED 2 s + ACKs
    const state = await snapshot(id);
    expect(state.actual.aspect).toBe('NS_GREEN');
    expect(await scheduledGoals(id)).toEqual([
      'INITIAL_DEMAND->EW_GREEN',
      'SCORE_ADVANTAGE->NS_GREEN',
    ]);
    const commands = await prisma.controllerCommand.findMany({
      where: { junctionId: id },
      orderBy: { issuedAt: 'asc' },
    });
    expect(commands.map((c) => c.targetAspect)).toEqual([
      'ALL_RED',
      'EW_GREEN',
      'EW_YELLOW',
      'ALL_RED',
      'NS_GREEN',
    ]);
  });

  it('switches when the green axis empties (CURRENT_AXIS_EMPTY)', async () => {
    const { id, forklift } = await ewGreen('S3');
    await arrive(id, { direction: 'SOUTH', vehicle_type: 'EMPLOYEE_VEHICLE' });
    await clear(id, forklift);

    await timers.advance(20_000);

    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
    expect((await scheduledGoals(id))[1]).toBe('CURRENT_AXIS_EMPTY->NS_GREEN');
  });

  it('ends a busy green at MAX_GREEN (60 s) when the other axis waits', async () => {
    const { id } = await ewGreen('S4');
    for (let i = 0; i < 4; i++) await arrive(id, { direction: 'WEST', vehicle_type: 'TRUCK' });
    await timers.advance(50_000); // EW green 50 s; NS still empty
    await arrive(id, { direction: 'NORTH', vehicle_type: 'EMPLOYEE_VEHICLE' });

    await timers.advance(9_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN'); // 59 s
    await timers.advance(10_000);

    expect((await scheduledGoals(id))[1]).toBe('MAX_GREEN->NS_GREEN');
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  });

  it('protects a low-priority vehicle from starvation behind heavy traffic (STARVATION)', async () => {
    const { id } = await ewGreen('S5');
    for (let i = 0; i < 4; i++) await arrive(id, { direction: 'EAST', vehicle_type: 'TRUCK' });
    await timers.advance(11_000);
    await arrive(id, { direction: 'NORTH', vehicle_type: 'EMPLOYEE_VEHICLE' });

    await timers.advance(44_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN'); // waited 44 s, not starved
    await timers.advance(10_000);

    expect((await scheduledGoals(id))[1]).toBe('STARVATION->NS_GREEN');
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  });

  it('never schedules a green while DEGRADED', async () => {
    const id = await readyJunction('S6');
    await request(app).put(`/api/controller/simulator/${id}`).send({ online: false }).expect(200);
    await request(app).put(`/api/controller/simulator/${id}`).send({ online: true }).expect(200);
    await timers.advance(1_000);

    await arrive(id, { direction: 'EAST', vehicle_type: 'TRUCK' });
    await timers.advance(30_000);

    const state = await snapshot(id);
    expect(state).toMatchObject({ mode: 'DEGRADED', actual: { aspect: 'ALL_RED' } });
    expect(await scheduledGoals(id)).toEqual([]);
  });

  it('exposes the scheduler inputs in the snapshot', async () => {
    const { id } = await ewGreen('S7');
    await arrive(id, { direction: 'NORTH', vehicle_type: 'TRUCK' });
    await timers.advance(3_000);

    expect((await snapshot(id)).scheduling).toMatchObject({
      // The EW forklift arrived 2.5 s before EW went green, so it has waited 5.5 s.
      EW: { count: 1, emergency_count: 0, score: 30 + 5, starved: false },
      NS: { count: 1, score: 40 + 3, oldest_wait_s: 3 },
    });
    expect((await snapshot(id)).scheduling.green_elapsed_ms).toBeGreaterThanOrEqual(3_000);
  });
});
