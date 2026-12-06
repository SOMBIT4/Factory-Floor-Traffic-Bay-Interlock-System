import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';

import { activeAxisOf } from '../../src/domain/junction/aspects.js';
import { isAllowedTransition } from '../../src/domain/safety/transition-graph.js';
import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';
import { postTelemetry, telemetry } from '../support/telemetry.js';

/**
 * CON-001 + SAF-001/002 under scheduling: bursts of parallel arrivals and clearances on every
 * approach while time advances and the scheduler cycles the junction. Afterwards the complete
 * command history must follow the transition graph, one command at a time.
 */
const application = createTestApplication();
const { app, prisma, timers } = application;

afterAll(async () => {
  application.stop();
  await prisma.$disconnect();
});

// Heavy: 12 rounds of parallel telemetry plus ~3 minutes of virtual time on the real database.
describe('scheduling under concurrent telemetry', { timeout: 60_000 }, () => {
  it('keeps every confirmed command on the safe transition graph', async () => {
    const id = uniqueJunctionId('SBURST');
    await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
    await timers.advance(250);

    const directions = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
    const active = new Map<string, number>(); // vehicle -> last sequence
    let next = 0;

    for (let round = 0; round < 12; round++) {
      const requests = Array.from({ length: 12 }, (_, i) => {
        const clearing = [...active.keys()][i];
        if (clearing && i % 3 === 0) {
          const seq = (active.get(clearing) ?? 1) + 1;
          active.delete(clearing);
          return telemetry(id, {
            vehicle_id: clearing,
            event_type: 'VEHICLE_CLEARED',
            sequence_no: seq,
          });
        }
        const vehicle = `B${String(next++)}`;
        active.set(vehicle, 1);
        return telemetry(id, {
          vehicle_id: vehicle,
          direction: directions[(round + i) % 4],
          vehicle_type: (['TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const)[i % 3],
        });
      });
      // Telemetry and timer-driven transitions race through the same junction executor.
      const responses = await Promise.all([
        ...requests.map((body) => postTelemetry(app, body)),
        timers.advance(4_000),
      ]);
      for (const response of responses) {
        if (response && 'status' in response) expect(response.status).toBe(200);
      }
    }
    await timers.advance(120_000);

    const commands = await prisma.controllerCommand.findMany({
      where: { junctionId: id },
      orderBy: { issuedAt: 'asc' },
    });
    expect(commands.length).toBeGreaterThan(8); // the junction really cycled
    expect(commands.filter((c) => c.status === 'PENDING').length).toBeLessThanOrEqual(1);
    let confirmed: string = 'UNKNOWN';
    for (const command of commands) {
      expect(command.fromAspect).toBe(confirmed);
      expect(isAllowedTransition(command.fromAspect, command.targetAspect)).toBe(true);
      if (command.status === 'CONFIRMED') confirmed = command.targetAspect;
    }
    // Both axes were served at some point.
    const greens = new Set(
      commands
        .filter((c) => c.targetAspect.endsWith('GREEN'))
        .map((c) => activeAxisOf(c.targetAspect)),
    );
    expect(greens).toEqual(new Set(['NS', 'EW']));
    expect((await prisma.junctionState.findUniqueOrThrow({ where: { junctionId: id } })).mode).toBe(
      'AUTOMATIC',
    );
  });
});
