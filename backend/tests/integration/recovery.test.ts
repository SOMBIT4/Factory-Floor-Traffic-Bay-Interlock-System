import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { JunctionSnapshotSchema } from '../../src/api/validators/junction.schemas.js';
import {
  createTestApplication,
  uniqueJunctionId,
  type TestApplication,
} from '../support/test-app.js';

/**
 * REC-001..004, AUD-004: a backend instance is "crashed" mid-transition (its timers are
 * dropped, nothing is cleaned up) and a SECOND, freshly built instance recovers on the same
 * database - exactly what happens after a process restart. Virtual time in both instances.
 */
const instances: TestApplication[] = [];

function newInstance(): TestApplication {
  const instance = createTestApplication();
  instances.push(instance);
  return instance;
}

afterAll(async () => {
  for (const instance of instances) {
    instance.stop();
    await instance.prisma.$disconnect();
  }
});

/** Simulates a crash: the process dies, so its timers and in-memory state are simply gone. */
function crash(instance: TestApplication): void {
  instance.stop();
}

async function snapshot(instance: TestApplication, id: string) {
  return JunctionSnapshotSchema.parse(
    (await request(instance.app).get(`/api/junctions/${id}`).expect(200)).body,
  );
}

async function commands(instance: TestApplication, id: string) {
  return instance.prisma.controllerCommand.findMany({
    where: { junctionId: id },
    orderBy: { issuedAt: 'asc' },
  });
}

/** Junction with NS_GREEN confirmed, then a switch to EW requested with NS_YELLOW left PENDING. */
async function crashedMidTransition(prefix: string) {
  const before = newInstance();
  const id = uniqueJunctionId(prefix);
  await request(before.app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  await before.timers.advance(250);
  await before.control.apply(
    id,
    { type: 'GOAL_REQUESTED', goal: 'NS_GREEN', source: 'MANUAL' },
    { actor: 'test' },
  );
  await before.timers.advance(2_500); // NS_GREEN confirmed
  await request(before.app)
    .put(`/api/controller/simulator/${id}`)
    .send({ mode: 'MANUAL_ACK' })
    .expect(200);
  await before.control.apply(
    id,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'MANUAL' },
    { actor: 'test' },
  );
  const pending = (await commands(before, id)).find((c) => c.status === 'PENDING');
  expect(pending?.targetAspect).toBe('NS_YELLOW');
  const auditBefore = await before.prisma.auditLog.count({ where: { junctionId: id } });
  const crashedAt = before.clock.ms;
  crash(before);
  return { id, pendingId: pending?.commandId ?? '', auditBefore, crashedAt };
}

describe('crash recovery after a restart (ED-018)', () => {
  it('abandons the unconfirmed command and descends with full clearance before resuming', async () => {
    const { id, pendingId, auditBefore, crashedAt } = await crashedMidTransition('RC1');
    const after = newInstance(); // the restarted process
    after.clock.set(crashedAt + 1_000); // it comes back one second after the crash

    await after.control.recoverAll({ junctionIds: [id] });

    expect(
      (await after.prisma.controllerCommand.findUniqueOrThrow({ where: { commandId: pendingId } }))
        .status,
    ).toBe('ABANDONED');
    expect(await snapshot(after, id)).toMatchObject({
      actual: { aspect: 'UNKNOWN' },
      controller_status: 'UNKNOWN',
      goal: { aspect: 'EW_GREEN' },
      pending_command: { target: 'NS_YELLOW' },
    });

    await after.timers.advance(10_000); // fresh yellow 5 s, then fresh all-red 2 s, then EW green
    const history = await commands(after, id);
    expect(history.map((c) => `${c.fromAspect}->${c.targetAspect}:${c.status}`)).toEqual([
      'UNKNOWN->ALL_RED:CONFIRMED',
      'ALL_RED->NS_GREEN:CONFIRMED',
      'NS_GREEN->NS_YELLOW:ABANDONED',
      'UNKNOWN->NS_YELLOW:CONFIRMED',
      'NS_YELLOW->ALL_RED:CONFIRMED',
      'ALL_RED->EW_GREEN:CONFIRMED',
    ]);
    const gap = (i: number) =>
      (history[i]?.issuedAt.getTime() ?? 0) - (history[i - 1]?.resolvedAt?.getTime() ?? 0);
    expect(gap(4)).toBeGreaterThanOrEqual(5_000); // yellow held from its fresh confirmation
    expect(gap(5)).toBeGreaterThanOrEqual(2_000); // all-red held from its fresh confirmation
    expect((await snapshot(after, id)).actual.aspect).toBe('EW_GREEN');

    // AUD-004: nothing written before the crash is lost; recovery is audited on top.
    const audit = await after.prisma.auditLog.findMany({
      where: { junctionId: id },
      orderBy: { id: 'asc' },
    });
    expect(audit.length).toBeGreaterThan(auditBefore);
    expect(audit.map((entry) => entry.eventType)).toEqual(
      expect.arrayContaining(['JUNCTION_CREATED', 'COMMAND_ABANDONED', 'RECOVERY_STARTED']),
    );
    expect(audit.find((e) => e.eventType === 'COMMAND_ABANDONED')).toMatchObject({
      actor: 'recovery',
      details: { command_id: pendingId, reason: 'RESTART' },
    });
  });

  it('keeps a DEGRADED junction degraded across a restart', async () => {
    const before = newInstance();
    const id = uniqueJunctionId('RC2');
    await request(before.app)
      .post('/api/junctions')
      .send({ junction_id: id, name: id })
      .expect(201);
    await before.timers.advance(250);
    await request(before.app)
      .put(`/api/controller/simulator/${id}`)
      .send({ online: false })
      .expect(200);
    crash(before);

    const after = newInstance();
    await after.control.recoverAll({ junctionIds: [id] });
    await after.timers.advance(5_000);

    expect(await snapshot(after, id)).toMatchObject({
      mode: 'DEGRADED',
      actual: { aspect: 'ALL_RED' },
      controller_status: 'ONLINE', // the fresh simulator answered the descent
    });
  });

  it('expires a manual override that ran out while the backend was down', async () => {
    const before = newInstance();
    const id = uniqueJunctionId('RC3');
    await request(before.app)
      .post('/api/junctions')
      .send({ junction_id: id, name: id })
      .expect(201);
    await before.timers.advance(250);
    await request(before.app)
      .post(`/api/junctions/${id}/commands`)
      .send({
        command_id: `${id}-op`,
        type: 'MANUAL_GREEN_REQUEST',
        direction: 'EAST',
        duration_seconds: 10,
        operator_id: 'op-1',
      })
      .expect(202);
    crash(before);

    const after = newInstance();
    after.clock.set(after.clock.ms + 60_000); // the outage lasted a minute
    await after.control.recoverAll({ junctionIds: [id] });

    expect(await snapshot(after, id)).toMatchObject({ mode: 'AUTOMATIC', manual_override: null });
  });

  it('persists queues across a restart (REC-001)', async () => {
    const before = newInstance();
    const id = uniqueJunctionId('RC4');
    await request(before.app)
      .post('/api/junctions')
      .send({ junction_id: id, name: id })
      .expect(201);
    await request(before.app)
      .post('/api/telemetry/events')
      .send({
        event_id: `${id}-e1`,
        event_type: 'VEHICLE_ARRIVED',
        junction_id: id,
        vehicle_id: 'T-1',
        vehicle_type: 'TRUCK',
        direction: 'SOUTH',
        sequence_no: 1,
        timestamp: new Date().toISOString(),
      })
      .expect(200);
    crash(before);

    const after = newInstance();
    await after.control.recoverAll({ junctionIds: [id] });

    expect((await snapshot(after, id)).queues.SOUTH.count).toBe(1);
  });
});
