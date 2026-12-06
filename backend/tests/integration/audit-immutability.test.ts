import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApplication, uniqueJunctionId } from '../support/test-app.js';

/**
 * AUD-003 / ED-019: the database itself rejects any change to audit history, whatever the
 * caller. Runs only against the verified *_test database (see tests/setup).
 */
describe('audit_logs is append-only', () => {
  const { app, prisma } = createTestApplication();
  const junctionId = uniqueJunctionId('AUDIT');

  beforeAll(async () => {
    await request(app)
      .post('/api/junctions')
      .send({ junction_id: junctionId, name: 'Audit' })
      .expect(201);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function auditRows() {
    return prisma.auditLog.findMany({ where: { junctionId } });
  }

  it.each([
    ['UPDATE', `UPDATE audit_logs SET actor = 'tampered' WHERE junction_id = $1`],
    ['DELETE', 'DELETE FROM audit_logs WHERE junction_id = $1'],
  ])('rejects %s and leaves the record unchanged', async (operation, sql) => {
    const before = await auditRows();

    await expect(prisma.$executeRawUnsafe(sql, junctionId)).rejects.toThrow(
      new RegExp(`append-only: ${operation} is not allowed`),
    );
    expect(await auditRows()).toEqual(before);
  });

  it('rejects DELETE even when no row matches', async () => {
    await expect(
      prisma.$executeRawUnsafe("DELETE FROM audit_logs WHERE junction_id = 'NO_SUCH_JUNCTION'"),
    ).rejects.toThrow(/append-only/);
  });

  it('rejects TRUNCATE', async () => {
    const countBefore = await prisma.auditLog.count();

    await expect(prisma.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(
      /append-only: TRUNCATE is not allowed/,
    );
    expect(await prisma.auditLog.count()).toBeGreaterThanOrEqual(countBefore);
    expect(await auditRows()).toHaveLength(2); // JUNCTION_CREATED + COMMAND_ISSUED
  });

  it('still accepts new audit records', async () => {
    await prisma.auditLog.create({
      data: { junctionId, eventType: 'TEST_APPEND', actor: 'test', details: { ok: true } },
    });

    expect(await auditRows()).toHaveLength(3);
  });
});

describe('database CHECK constraints (defence in depth)', () => {
  const { prisma } = createTestApplication();

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each([
    ['yellow below 5000 ms', { yellowMs: 4000 }],
    ['all-red below 2000 ms', { allRedMs: 1000 }],
    ['max green below min green', { minGreenMs: 20000, maxGreenMs: 10000 }],
  ])('rejects a junction with %s even when written directly', async (_label, override) => {
    const id = uniqueJunctionId('CHK');

    await expect(
      prisma.junction.create({
        data: {
          id,
          name: 'Direct write',
          yellowMs: 5000,
          allRedMs: 2000,
          minGreenMs: 10000,
          maxGreenMs: 60000,
          ...override,
        },
      }),
    ).rejects.toThrow();
    expect(await prisma.junction.count({ where: { id } })).toBe(0);
  });

  it('rejects a malformed junction id written directly', async () => {
    await expect(
      prisma.junction.create({
        data: {
          id: 'lower_case',
          name: 'Direct write',
          yellowMs: 5000,
          allRedMs: 2000,
          minGreenMs: 10000,
          maxGreenMs: 60000,
        },
      }),
    ).rejects.toThrow();
  });
});
