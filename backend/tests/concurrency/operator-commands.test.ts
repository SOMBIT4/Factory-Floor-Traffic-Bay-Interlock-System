import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';

/** MAN-004, MAN-006, CON-004: operator commands race through the junction executor. */
const application = createTestApplication();
const { app, prisma, timers } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

async function readyJunction(prefix: string) {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  await timers.advance(250);
  return id;
}

describe('concurrent operator commands', () => {
  it('10 simultaneous conflicting manual requests: exactly one applied, the rest refresh or 409', async () => {
    const id = await readyJunction('CMAN');

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        request(app)
          .post(`/api/junctions/${id}/commands`)
          .send({
            command_id: `${id}-op-${String(i)}`,
            type: 'MANUAL_GREEN_REQUEST',
            direction: i % 2 === 0 ? 'NORTH' : 'EAST',
            operator_id: `operator-${String(i)}`,
          }),
      ),
    );

    const applied = responses.filter((r) => (r.body as { outcome?: string }).outcome === 'APPLIED');
    const refreshed = responses.filter(
      (r) => (r.body as { outcome?: string }).outcome === 'REFRESHED',
    );
    const conflicts = responses.filter((r) => r.status === 409);
    expect(applied).toHaveLength(1);
    expect(applied.length + refreshed.length + conflicts.length).toBe(10);
    expect(
      conflicts.every(
        (r) =>
          (r.body as { error: { code: string } }).error.code === 'MANUAL_TRANSITION_IN_PROGRESS',
      ),
    ).toBe(true);
    expect(await prisma.operatorCommand.count({ where: { junctionId: id } })).toBe(10);
    expect(
      await prisma.auditLog.count({
        where: { junctionId: id, eventType: 'MANUAL_OVERRIDE_STARTED' },
      }),
    ).toBe(1);
  });

  it('the same command_id sent 10 times at once is applied once', async () => {
    const id = await readyJunction('CDUPC');
    const body = {
      command_id: `${id}-same`,
      type: 'MANUAL_GREEN_REQUEST',
      direction: 'WEST',
      operator_id: 'operator-1',
    };

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).post(`/api/junctions/${id}/commands`).send(body),
      ),
    );

    expect(responses.every((r) => r.status === 202)).toBe(true);
    expect(responses.filter((r) => !(r.body as { duplicate: boolean }).duplicate)).toHaveLength(1);
    expect(await prisma.operatorCommand.count({ where: { commandId: body.command_id } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { junctionId: id, eventType: 'MANUAL_OVERRIDE_STARTED' },
      }),
    ).toBe(1);
  });
});
