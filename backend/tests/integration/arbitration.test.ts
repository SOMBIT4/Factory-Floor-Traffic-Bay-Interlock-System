import { randomUUID } from 'node:crypto';

import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { ErrorResponseSchema } from '../../src/api/validators/common.schemas.js';
import { OperatorCommandResponseSchema } from '../../src/api/validators/command.schemas.js';
import { JunctionSnapshotSchema } from '../../src/api/validators/junction.schemas.js';
import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';
import { postTelemetry, telemetry, type TelemetryBody } from '../support/telemetry.js';

/**
 * EMG-001..005, MAN-001..006 end to end: emergency telemetry and operator commands over HTTP,
 * real PostgreSQL, simulated controller, virtual time.
 */
const application = createTestApplication();
const { app, prisma, timers } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

let seq = 0;
// Unique per run: command ids are global and stored permanently (append-only, MAN-006).
const RUN = randomUUID().slice(0, 8);
const nextId = (prefix: string) => `${prefix}-${RUN}-${String(seq++)}`;

async function readyJunction(prefix: string): Promise<string> {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  await timers.advance(250);
  return id;
}

async function snapshot(id: string) {
  return JunctionSnapshotSchema.parse(
    (await request(app).get(`/api/junctions/${id}`).expect(200)).body,
  );
}

async function arrive(id: string, overrides: Partial<TelemetryBody>) {
  const body = telemetry(id, { vehicle_id: nextId('V'), ...overrides });
  await postTelemetry(app, body).expect(200);
  await timers.advance(0);
  return body;
}

async function clear(id: string, arrival: TelemetryBody) {
  await postTelemetry(app, {
    ...telemetry(id, { vehicle_id: arrival.vehicle_id, direction: arrival.direction }),
    vehicle_type: arrival.vehicle_type,
    event_type: 'VEHICLE_CLEARED',
    sequence_no: 2,
  }).expect(200);
  await timers.advance(0);
}

function command(id: string, body: object) {
  return request(app).post(`/api/junctions/${id}/commands`).send(body);
}

function manualGreen(id: string, direction: string, extra: object = {}) {
  return command(id, {
    command_id: nextId('op'),
    type: 'MANUAL_GREEN_REQUEST',
    direction,
    operator_id: 'operator-1',
    ...extra,
  });
}

function returnToAutomatic(id: string, commandId = nextId('op')) {
  return command(id, {
    command_id: commandId,
    type: 'RETURN_TO_AUTOMATIC',
    operator_id: 'operator-1',
  });
}

async function commandsOf(id: string) {
  return (
    await prisma.controllerCommand.findMany({
      where: { junctionId: id },
      orderBy: { issuedAt: 'asc' },
    })
  ).map((c) => c.targetAspect);
}

/** NS green confirmed for a waiting forklift. */
async function nsGreen(prefix: string) {
  const id = await readyJunction(prefix);
  await arrive(id, { direction: 'NORTH', vehicle_type: 'FORKLIFT' });
  await timers.advance(2_500);
  expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  return id;
}

describe('emergency preemption (EMG-001..005)', () => {
  it('preempts a 1 s old green (no minimum green) through full clearance', async () => {
    const id = await nsGreen('E1');

    await timers.advance(1_000);
    const ambulance = await arrive(id, { direction: 'WEST', vehicle_type: 'EMERGENCY' });
    expect(await snapshot(id)).toMatchObject({
      mode: 'EMERGENCY',
      emergency: { active: true, axis: 'EW', count: 1 },
      goal: { aspect: 'EW_GREEN', source: 'EMERGENCY' },
    });

    await timers.advance(4_999);
    expect((await snapshot(id)).actual.aspect).toBe('NS_YELLOW'); // clearance never skipped
    await timers.advance(3_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN');
    expect(await commandsOf(id)).toEqual([
      'ALL_RED',
      'NS_GREEN',
      'NS_YELLOW',
      'ALL_RED',
      'EW_GREEN',
    ]);

    await clear(id, ambulance);
    expect(await snapshot(id)).toMatchObject({ mode: 'AUTOMATIC', emergency: { active: false } });
  });

  it('serves two emergencies first-in first-out', async () => {
    const id = await readyJunction('E2');
    const first = await arrive(id, { direction: 'EAST', vehicle_type: 'EMERGENCY' });
    await timers.advance(500);
    await arrive(id, { direction: 'SOUTH', vehicle_type: 'EMERGENCY' });

    expect((await snapshot(id)).emergency).toEqual({ active: true, axis: 'EW', count: 2 });
    await timers.advance(3_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN');

    await clear(id, first);
    expect((await snapshot(id)).goal).toMatchObject({ aspect: 'NS_GREEN', source: 'EMERGENCY' });
    await timers.advance(10_000);
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  });

  it('never gives a DEGRADED junction a green; the emergency is flagged (EMG-005)', async () => {
    const id = await readyJunction('E3');
    await request(app).put(`/api/controller/simulator/${id}`).send({ online: false }).expect(200);
    await arrive(id, { direction: 'EAST', vehicle_type: 'EMERGENCY' });
    await request(app).put(`/api/controller/simulator/${id}`).send({ online: true }).expect(200);
    await timers.advance(20_000);

    expect(await snapshot(id)).toMatchObject({
      mode: 'DEGRADED',
      actual: { aspect: 'ALL_RED' },
      emergency: { active: true, axis: 'EW' },
    });
    expect(
      await prisma.auditLog.count({
        where: { junctionId: id, eventType: 'EMERGENCY_DURING_FAULT' },
      }),
    ).toBe(1);

    // After the operator's fault reset the waiting emergency is served first.
    const reset = await returnToAutomatic(id).expect(202);
    expect(OperatorCommandResponseSchema.parse(reset.body)).toMatchObject({
      outcome: 'FAULT_RESET',
      mode: 'EMERGENCY',
      goal: 'EW_GREEN',
    });
    await timers.advance(3_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN');
  });
});

describe('operator commands (MAN-001..006)', () => {
  it('MANUAL_GREEN_REQUEST holds the axis green until it expires', async () => {
    const id = await nsGreen('M1');

    const response = await manualGreen(id, 'EAST', { duration_seconds: 30, reason: 'crane lift' });

    expect(response.status).toBe(202);
    expect(OperatorCommandResponseSchema.parse(response.body)).toMatchObject({
      outcome: 'APPLIED',
      mode: 'MANUAL',
      goal: 'EW_GREEN',
      duplicate: false,
    });
    await timers.advance(8_000);
    expect(await snapshot(id)).toMatchObject({
      mode: 'MANUAL',
      actual: { aspect: 'EW_GREEN' },
      manual_override: { axis: 'EW', suspended: false },
    });

    await timers.advance(22_000); // 30 s after the request
    expect(await snapshot(id)).toMatchObject({ mode: 'AUTOMATIC', manual_override: null });
  });

  it('refreshes the same axis and rejects the other axis mid-transition (409)', async () => {
    const id = await nsGreen('M2');
    await manualGreen(id, 'WEST').expect(202);

    const refresh = await manualGreen(id, 'EAST');
    const conflict = await manualGreen(id, 'NORTH');

    expect(OperatorCommandResponseSchema.parse(refresh.body).outcome).toBe('REFRESHED');
    expect(conflict.status).toBe(409);
    expect(ErrorResponseSchema.parse(conflict.body).error.code).toBe(
      'MANUAL_TRANSITION_IN_PROGRESS',
    );
  });

  it('rejects manual control during an emergency (409 EMERGENCY_ACTIVE)', async () => {
    const id = await readyJunction('M3');
    await arrive(id, { direction: 'NORTH', vehicle_type: 'EMERGENCY' });

    const response = await manualGreen(id, 'EAST');

    expect(response.status).toBe(409);
    expect(ErrorResponseSchema.parse(response.body).error.code).toBe('EMERGENCY_ACTIVE');
  });

  it('RETURN_TO_AUTOMATIC ends manual control; in AUTOMATIC it changes nothing', async () => {
    const id = await nsGreen('M4');
    await manualGreen(id, 'EAST').expect(202);

    const back = await returnToAutomatic(id).expect(202);
    const again = await returnToAutomatic(id).expect(202);

    expect(OperatorCommandResponseSchema.parse(back.body)).toMatchObject({
      outcome: 'APPLIED',
      mode: 'AUTOMATIC',
    });
    expect(OperatorCommandResponseSchema.parse(again.body).outcome).toBe('NO_CHANGE');
  });

  it('refuses a fault reset until it is safe (409), then resets', async () => {
    const id = await readyJunction('M5');
    await request(app).put(`/api/controller/simulator/${id}`).send({ online: false }).expect(200);

    const tooEarly = await returnToAutomatic(id);
    expect(tooEarly.status).toBe(409);
    expect(ErrorResponseSchema.parse(tooEarly.body).error).toMatchObject({
      code: 'RECOVERY_PRECONDITIONS_NOT_MET',
      message: expect.stringContaining('CONTROLLER_ONLINE') as string,
    });

    await request(app).put(`/api/controller/simulator/${id}`).send({ online: true }).expect(200);
    await timers.advance(1_000);
    const reset = await returnToAutomatic(id).expect(202);
    expect(OperatorCommandResponseSchema.parse(reset.body)).toMatchObject({
      outcome: 'FAULT_RESET',
      mode: 'AUTOMATIC',
    });
  });

  it('replays a repeated command_id (also a 409) and rejects a reused id with another payload', async () => {
    const id = await readyJunction('M6');
    await arrive(id, { direction: 'NORTH', vehicle_type: 'EMERGENCY' });
    const body = {
      command_id: nextId('op'),
      type: 'MANUAL_GREEN_REQUEST',
      direction: 'EAST',
      operator_id: 'op-1',
    };

    const first = await command(id, body);
    const replay = await command(id, body);
    const reused = await command(id, { ...body, direction: 'WEST' });

    expect([first.status, replay.status, reused.status]).toEqual([409, 409, 409]);
    expect(ErrorResponseSchema.parse(replay.body).error.message).toContain('replayed');
    expect(ErrorResponseSchema.parse(reused.body).error.code).toBe('COMMAND_ID_CONFLICT');
    expect(await prisma.operatorCommand.count({ where: { commandId: body.command_id } })).toBe(1);
  });

  it('validates commands and audits who issued them', async () => {
    const id = await nsGreen('M7');

    await command(id, {
      command_id: 'x',
      type: 'MANUAL_GREEN_REQUEST',
      direction: 'EAST',
      operator_id: 'o',
      duration_seconds: 5,
    }).expect(400);
    await command(id, { command_id: 'y', type: 'GO_GREEN_NOW', operator_id: 'o' }).expect(400);
    await command('NO_SUCH_JUNCTION_CMD', {
      command_id: nextId('op'),
      type: 'RETURN_TO_AUTOMATIC',
      operator_id: 'o',
    }).expect(404);
    await manualGreen(id, 'EAST').expect(202);

    expect(
      await prisma.auditLog.findFirstOrThrow({
        where: { junctionId: id, eventType: 'MANUAL_OVERRIDE_STARTED' },
      }),
    ).toMatchObject({ actor: 'operator:operator-1' });
  });
});
