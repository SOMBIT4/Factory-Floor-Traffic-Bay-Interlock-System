import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { ErrorResponseSchema } from '../../src/api/validators/common.schemas.js';
import { ControllerAckResponseSchema } from '../../src/api/validators/controller.schemas.js';
import { JunctionSnapshotSchema } from '../../src/api/validators/junction.schemas.js';
import { signalsForAspect } from '../../src/domain/junction/junction.js';
import {
  createTestApplication,
  uniqueJunctionId,
  type TestApplication,
} from '../support/test-app.js';

/**
 * Phase 5 wiring (CTL-001..010, SAF-002/005/006/007/008, CON-005): the real application on
 * the test database, with a fake clock and manual timers so every hold is measured exactly.
 */
const application: TestApplication = createTestApplication();
const { app, prisma, timers, control, clock } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

async function createJunction(prefix = 'CTL'): Promise<string> {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  return id;
}

async function snapshot(id: string) {
  return JunctionSnapshotSchema.parse(
    (await request(app).get(`/api/junctions/${id}`).expect(200)).body,
  );
}

async function commands(id: string) {
  return prisma.controllerCommand.findMany({
    where: { junctionId: id },
    orderBy: { issuedAt: 'asc' },
  });
}

async function auditTypes(id: string) {
  return (
    await prisma.auditLog.findMany({ where: { junctionId: id }, orderBy: { id: 'asc' } })
  ).map((entry) => entry.eventType);
}

function setSimulator(id: string, body: object) {
  return request(app).put(`/api/controller/simulator/${id}`).send(body).expect(200);
}

function ack(body: object) {
  return request(app).post('/api/controller/ack').send(body);
}

/**
 * A junction whose initial ALL_RED was confirmed automatically, then switched to MANUAL_ACK
 * and asked for NS_GREEN: the NS_GREEN command is left PENDING for the test to answer.
 */
async function manualJunctionWithPendingGreen(prefix: string): Promise<string> {
  const id = await createJunction(prefix);
  await timers.advance(250); // initial ALL_RED confirmed by AUTO_ACK
  await setSimulator(id, { mode: 'MANUAL_ACK' });
  await goal(id, 'NS_GREEN');
  await timers.advance(2_000); // all-red hold elapsed: NS_GREEN issued, awaiting manual ACK
  return id;
}

async function pendingCommand(id: string) {
  return prisma.controllerCommand.findFirstOrThrow({
    where: { junctionId: id, status: 'PENDING' },
  });
}

/** Asks the state machine for a goal the way the scheduler/operator phases will. */
function goal(id: string, aspect: 'ALL_RED' | 'NS_GREEN' | 'EW_GREEN') {
  return control.apply(
    id,
    { type: 'GOAL_REQUESTED', goal: aspect, source: 'SCHEDULER' },
    { actor: 'test' },
  );
}

describe('start-up and confirmation (CTL-002, SAF-005)', () => {
  it('a new junction commands ALL_RED; the simulator ACK confirms it after 250 ms', async () => {
    const id = await createJunction();

    const before = await snapshot(id);
    expect(before).toMatchObject({
      actual: { aspect: 'UNKNOWN' },
      sync_status: 'AWAITING_CONFIRMATION',
      pending_command: { target: 'ALL_RED' },
    });
    const [command] = await commands(id);
    expect(command).toMatchObject({
      status: 'PENDING',
      fromAspect: 'UNKNOWN',
      targetAspect: 'ALL_RED',
    });
    expect(command?.dispatchedAt).not.toBeNull(); // outbox: sent after commit

    await timers.advance(250);

    const after = await snapshot(id);
    expect(after).toMatchObject({
      actual: { aspect: 'ALL_RED', signals: signalsForAspect('ALL_RED') },
      controller_status: 'ONLINE',
      sync_status: 'IN_SYNC',
      pending_command: null,
    });
    expect((await commands(id))[0]).toMatchObject({ status: 'CONFIRMED' });
    expect(await auditTypes(id)).toEqual([
      'JUNCTION_CREATED',
      'COMMAND_ISSUED',
      'CONTROLLER_STATUS_CHANGED',
      'COMMAND_CONFIRMED',
    ]);
  });
});

describe('full phase cycle with real persistence (SAF-002, SAF-007)', () => {
  it('NS green -> EW green holds yellow >= 5 s and all-red >= 2 s from each confirmation', async () => {
    const id = await createJunction('CYC');
    await timers.advance(250); // ALL_RED confirmed

    await goal(id, 'NS_GREEN');
    await timers.advance(10_000); // all-red hold, NS_GREEN issued and confirmed
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');

    await goal(id, 'EW_GREEN');
    await timers.advance(15_000);
    expect((await snapshot(id)).actual.aspect).toBe('EW_GREEN');

    const history = await commands(id);
    expect(history.map((c) => `${c.fromAspect}->${c.targetAspect}:${c.status}`)).toEqual([
      'UNKNOWN->ALL_RED:CONFIRMED',
      'ALL_RED->NS_GREEN:CONFIRMED',
      'NS_GREEN->NS_YELLOW:CONFIRMED',
      'NS_YELLOW->ALL_RED:CONFIRMED',
      'ALL_RED->EW_GREEN:CONFIRMED',
    ]);
    // Each step is issued only after the previous aspect was confirmed and held.
    const gap = (i: number) =>
      (history[i]?.issuedAt.getTime() ?? 0) - (history[i - 1]?.resolvedAt?.getTime() ?? 0);
    expect(gap(1)).toBeGreaterThanOrEqual(2_000); // ALL_RED -> NS_GREEN
    expect(gap(3)).toBeGreaterThanOrEqual(5_000); // NS_YELLOW -> ALL_RED
    expect(gap(4)).toBeGreaterThanOrEqual(2_000); // ALL_RED -> EW_GREEN
  });
});

describe('manual acknowledgement through POST /api/controller/ack (CTL-001)', () => {
  it('applies an ACK once and answers repeats as DUPLICATE', async () => {
    const id = await manualJunctionWithPendingGreen('MAN');
    const pending = await pendingCommand(id);

    const first = await ack({
      junction_id: id,
      command_id: pending.commandId,
      status: 'ACK',
      reported_signals: signalsForAspect('NS_GREEN'),
    });
    const second = await ack({ junction_id: id, command_id: pending.commandId, status: 'ACK' });

    expect(first.status).toBe(200);
    expect(ControllerAckResponseSchema.parse(first.body).result).toBe('APPLIED');
    expect(ControllerAckResponseSchema.parse(second.body).result).toBe('DUPLICATE');
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  });

  it('rejects unknown commands (404), foreign commands (409) and ACK without command_id (400)', async () => {
    const a = await createJunction('ERR');
    const b = await createJunction('ERR');
    const [commandOfA] = await commands(a);

    const unknown = await ack({ junction_id: a, command_id: 'no-such-command', status: 'ACK' });
    const foreign = await ack({ junction_id: b, command_id: commandOfA?.commandId, status: 'ACK' });
    const missing = await ack({ junction_id: a, status: 'ACK' });

    expect([unknown.status, foreign.status, missing.status]).toEqual([404, 409, 400]);
    expect(ErrorResponseSchema.parse(unknown.body).error.code).toBe('UNKNOWN_COMMAND');
    expect(ErrorResponseSchema.parse(foreign.body).error.code).toBe('COMMAND_JUNCTION_MISMATCH');
    expect(ErrorResponseSchema.parse(missing.body).error.details?.[0]?.path).toBe('command_id');
  });

  it('applies a delayed ACK later (202, CTL-005)', async () => {
    const id = await manualJunctionWithPendingGreen('DLY');
    const pending = await pendingCommand(id);

    const response = await ack({
      junction_id: id,
      command_id: pending.commandId,
      status: 'ACK',
      delay_ms: 1_000,
    });

    expect(response.status).toBe(202);
    expect(ControllerAckResponseSchema.parse(response.body).result).toBe('SCHEDULED');
    expect((await snapshot(id)).actual.aspect).toBe('ALL_RED');
    await timers.advance(1_000);
    expect((await snapshot(id)).actual.aspect).toBe('NS_GREEN');
  });
});

describe('faults -> DEGRADED and fail-safe descent (SAF-006, CTL-003, CTL-004, CTL-007)', () => {
  it('NACK: degraded, then descends via the possibly-active yellow to ALL_RED', async () => {
    const id = await createJunction('NAK');
    await timers.advance(250);
    await goal(id, 'NS_GREEN');
    await timers.advance(3_000); // NS_GREEN confirmed
    await setSimulator(id, { next_response: 'NACK' });

    await goal(id, 'EW_GREEN'); // NS_YELLOW issued -> NACKed after 250 ms
    await timers.advance(250);

    const degraded = await snapshot(id);
    expect(degraded).toMatchObject({
      mode: 'DEGRADED',
      fault_reason: 'CONTROLLER_NACK',
      goal: { aspect: 'ALL_RED', source: 'FAIL_SAFE' },
      pending_command: { target: 'NS_YELLOW' },
    });
    await timers.advance(10_000);
    expect(await snapshot(id)).toMatchObject({
      mode: 'DEGRADED',
      actual: { aspect: 'ALL_RED' },
      sync_status: 'IN_SYNC',
    });
    expect((await commands(id)).map((c) => `${c.targetAspect}:${c.status}`)).toEqual([
      'ALL_RED:CONFIRMED',
      'NS_GREEN:CONFIRMED',
      'NS_YELLOW:NACKED',
      'NS_YELLOW:CONFIRMED',
      'ALL_RED:CONFIRMED',
    ]);
    expect(await auditTypes(id)).toEqual(
      expect.arrayContaining(['COMMAND_REJECTED', 'FAULT_DETECTED', 'MODE_CHANGED']),
    );
  });

  it('no response: times out after 3 s; a late ACK is audited as IGNORED_LATE', async () => {
    const id = await createJunction('TMO');
    await timers.advance(250);
    await setSimulator(id, { next_response: 'NO_RESPONSE' });
    await goal(id, 'NS_GREEN');
    await timers.advance(2_000); // NS_GREEN issued, never answered
    const silent = (await commands(id)).find((c) => c.status === 'PENDING');

    await timers.advance(2_999);
    expect((await snapshot(id)).mode).toBe('AUTOMATIC');
    await timers.advance(1);
    expect(await snapshot(id)).toMatchObject({ mode: 'DEGRADED', fault_reason: 'ACK_TIMEOUT' });
    expect(
      (
        await prisma.controllerCommand.findUniqueOrThrow({
          where: { commandId: silent?.commandId ?? '' },
        })
      ).status,
    ).toBe('TIMED_OUT');

    const late = await ack({ junction_id: id, command_id: silent?.commandId, status: 'ACK' });
    expect(ControllerAckResponseSchema.parse(late.body).result).toBe('IGNORED_LATE');
    const ignored = await prisma.auditLog.findFirstOrThrow({
      where: { junctionId: id, eventType: 'FEEDBACK_IGNORED' },
    });
    expect(ignored.details).toMatchObject({ reason: 'LATE', command_status: 'TIMED_OUT' });
  });

  it('OFFLINE: degraded, no commands while offline; ONLINE resumes the descent but stays DEGRADED', async () => {
    const id = await createJunction('OFF');
    await timers.advance(250);
    await goal(id, 'EW_GREEN');
    await timers.advance(3_000);
    const before = (await commands(id)).length;

    await setSimulator(id, { online: false });
    expect(await snapshot(id)).toMatchObject({
      mode: 'DEGRADED',
      controller_status: 'OFFLINE',
      actual: { aspect: 'UNKNOWN' },
    });
    await timers.advance(10_000);
    expect(await commands(id)).toHaveLength(before);

    await setSimulator(id, { online: true });
    await timers.advance(10_000);
    const after = await commands(id);
    expect(after.slice(before).map((c) => c.targetAspect)).toEqual(['EW_YELLOW', 'ALL_RED']);
    expect(await snapshot(id)).toMatchObject({ mode: 'DEGRADED', actual: { aspect: 'ALL_RED' } });
  });

  it('MISREPORT: a report that differs from the command is a fault (SAF-008)', async () => {
    const id = await createJunction('MIS');
    await timers.advance(250);
    await setSimulator(id, { next_response: 'MISREPORT' });
    await goal(id, 'NS_GREEN');
    await timers.advance(2_250);

    expect(await snapshot(id)).toMatchObject({ mode: 'DEGRADED', fault_reason: 'REPORT_MISMATCH' });
    expect(await auditTypes(id)).toContain('REPORT_MISMATCH');
  });

  it('a conflicting report (both axes green) is a fault and goes straight to ALL_RED', async () => {
    const id = await manualJunctionWithPendingGreen('CNF');
    const pending = await pendingCommand(id);

    const response = await ack({
      junction_id: id,
      command_id: pending.commandId,
      status: 'ACK',
      reported_signals: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'GREEN', WEST: 'GREEN' },
    });

    expect(ControllerAckResponseSchema.parse(response.body).result).toBe('APPLIED');
    expect(await snapshot(id)).toMatchObject({
      mode: 'DEGRADED',
      fault_reason: 'REPORT_CONFLICT',
      pending_command: { target: 'ALL_RED' },
    });
  });
});

describe('database guarantees', () => {
  it('refuses a second PENDING command for the same junction (partial unique index)', async () => {
    const id = await createJunction('UNQ');
    const now = new Date(clock.ms);

    await expect(
      prisma.controllerCommand.create({
        data: {
          commandId: `forged-${id}`,
          junctionId: id,
          fromAspect: 'UNKNOWN',
          targetAspect: 'ALL_RED',
          issuedAt: now,
          ackDeadline: new Date(now.getTime() + 3_000),
        },
      }),
    ).rejects.toThrow();
  });

  it('outbox: a command whose dispatch failed is re-sent by the sweep (CON-005)', async () => {
    const send = vi
      .spyOn(application.simulator, 'send')
      .mockRejectedValueOnce(new Error('link down'));
    const id = await createJunction('OBX');
    const [command] = await commands(id);
    expect(command?.dispatchedAt).toBeNull();

    clock.set(clock.ms + 2_500); // past the sweep's grace period, before the ACK deadline
    await control.sweep({ junctionIds: [id] });

    expect(send).toHaveBeenCalledTimes(2);
    expect(
      (
        await prisma.controllerCommand.findUniqueOrThrow({
          where: { commandId: command?.commandId ?? '' },
        })
      ).dispatchedAt,
    ).not.toBeNull();
    await timers.advance(250);
    expect((await snapshot(id)).actual.aspect).toBe('ALL_RED');
  });
});

describe('simulator endpoint (CTL-010)', () => {
  it('shows settings and received commands; 404 for an unknown junction; 400 for bad input', async () => {
    const id = await createJunction('SIM');
    await timers.advance(250);

    const state = await request(app).get(`/api/controller/simulator/${id}`).expect(200);
    expect(state.body).toMatchObject({
      junction_id: id,
      mode: 'AUTO_ACK',
      latency_ms: 250,
      online: true,
      displayed_aspect: 'ALL_RED',
      recent_commands: [{ target: 'ALL_RED', response: 'ACK' }],
    });
    await request(app).get('/api/controller/simulator/NO_SUCH_SIM').expect(404);
    await request(app).put(`/api/controller/simulator/${id}`).send({ mode: 'FAST' }).expect(400);
  });
});
