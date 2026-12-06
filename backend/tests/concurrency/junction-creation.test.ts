import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';

/**
 * Real parallel HTTP requests against a listening server and a real connection pool:
 * the primary key, not application code, guarantees a single winner.
 */
describe('concurrent junction creation', () => {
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

  it('10 simultaneous POSTs with the same id yield exactly one 201 and nine 409s', async () => {
    const id = uniqueJunctionId('RACE');

    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, attempt) =>
        fetch(`${baseUrl}/api/junctions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ junction_id: id, name: `Attempt ${String(attempt)}` }),
        }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    const codes = await Promise.all(
      responses
        .filter((response) => response.status === 409)
        .map(
          async (response) => ((await response.json()) as { error: { code: string } }).error.code,
        ),
    );

    expect(statuses).toEqual([201, 409, 409, 409, 409, 409, 409, 409, 409, 409]);
    expect(new Set(codes)).toEqual(new Set(['JUNCTION_ALREADY_EXISTS']));
    expect(await prisma.junction.count({ where: { id } })).toBe(1);
    expect(await prisma.junctionState.count({ where: { junctionId: id } })).toBe(1);
    // JUNCTION_CREATED + COMMAND_ISSUED (initial ALL_RED) for the single winner only.
    expect(await prisma.auditLog.count({ where: { junctionId: id } })).toBe(2);
    expect(await prisma.controllerCommand.count({ where: { junctionId: id } })).toBe(1);
  });

  it('creates different junctions in parallel without interference', async () => {
    const ids = Array.from({ length: 10 }, () => uniqueJunctionId('PAR'));

    const responses = await Promise.all(
      ids.map((id) =>
        fetch(`${baseUrl}/api/junctions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ junction_id: id, name: id }),
        }),
      ),
    );

    expect(responses.map((response) => response.status)).toEqual(Array(10).fill(201));
    expect(await prisma.junction.count({ where: { id: { in: ids } } })).toBe(10);
    expect(await prisma.auditLog.count({ where: { junctionId: { in: ids } } })).toBe(20);
    expect(
      await prisma.controllerCommand.count({
        where: { junctionId: { in: ids }, status: 'PENDING' },
      }),
    ).toBe(10);
  });
});
