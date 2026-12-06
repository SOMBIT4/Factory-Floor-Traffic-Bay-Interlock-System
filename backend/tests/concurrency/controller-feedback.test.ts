import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { signalsForAspect } from '../../src/domain/junction/junction.js';
import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';

/**
 * CON-004: controller feedback and timer ticks for one junction are serialised by the same
 * executor, so racing inputs produce exactly one outcome.
 */
const application = createTestApplication();
const { app, prisma, timers, control } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

async function junctionAwaitingManualAck(prefix: string) {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  await timers.advance(250); // initial ALL_RED confirmed automatically
  await request(app)
    .put(`/api/controller/simulator/${id}`)
    .send({ mode: 'MANUAL_ACK' })
    .expect(200);
  await control.apply(
    id,
    { type: 'GOAL_REQUESTED', goal: 'EW_GREEN', source: 'SCHEDULER' },
    { actor: 'test' },
  );
  await timers.advance(2_000); // EW_GREEN issued, awaiting manual ACK
  const pending = await prisma.controllerCommand.findFirstOrThrow({
    where: { junctionId: id, status: 'PENDING' },
  });
  return { id, commandId: pending.commandId };
}

describe('concurrent controller feedback', () => {
  it('10 simultaneous identical ACKs: applied once, 9 duplicates', async () => {
    const { id, commandId } = await junctionAwaitingManualAck('CACK');

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        control.handleFeedback(
          {
            junctionId: id,
            commandId,
            status: 'ACK',
            reportedSignals: signalsForAspect('EW_GREEN'),
          },
          { actor: 'test' },
        ),
      ),
    );

    expect(results.filter((r) => r.result === 'APPLIED')).toHaveLength(1);
    expect(results.filter((r) => r.result === 'DUPLICATE')).toHaveLength(9);
    expect(
      await prisma.auditLog.count({ where: { junctionId: id, eventType: 'COMMAND_CONFIRMED' } }),
    ).toBe(2); // initial ALL_RED + EW_GREEN, never twice
  });

  it('an ACK racing the timeout tick at the deadline yields exactly one outcome (timeout wins)', async () => {
    const { id, commandId } = await junctionAwaitingManualAck('CRACE');
    const command = await prisma.controllerCommand.findUniqueOrThrow({ where: { commandId } });
    application.clock.set(command.ackDeadline.getTime());

    const [feedback] = await Promise.all([
      control.handleFeedback({ junctionId: id, commandId, status: 'ACK' }, { actor: 'test' }),
      control.tick(id),
    ]);

    expect(feedback.result).toBe('IGNORED_LATE');
    expect(
      (await prisma.controllerCommand.findUniqueOrThrow({ where: { commandId } })).status,
    ).toBe('TIMED_OUT');
    const state = await prisma.junctionState.findUniqueOrThrow({ where: { junctionId: id } });
    expect(state).toMatchObject({ mode: 'DEGRADED', faultReason: 'ACK_TIMEOUT' });
    expect(
      await prisma.auditLog.count({ where: { junctionId: id, eventType: 'COMMAND_TIMED_OUT' } }),
    ).toBe(1);
  });
});
