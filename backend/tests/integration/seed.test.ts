import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { afterAll, describe, expect, it } from 'vitest';

import { createTestApplication } from '../support/test-app.js';
import { BACKEND_ROOT } from '../support/test-database.js';

const run = promisify(execFile);

/** Runs prisma/seed.ts in a child process against the test database (DATABASE_URL from setup). */
async function runSeed(): Promise<void> {
  await run(process.execPath, ['--import', 'tsx', 'prisma/seed.ts'], {
    cwd: BACKEND_ROOT,
    env: { ...process.env },
  });
}

describe('seed (JUN-003)', () => {
  const { prisma } = createTestApplication();

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates JUNCTION_A once and is idempotent across repeated runs', async () => {
    await runSeed();
    await runSeed();

    const junction = await prisma.junction.findUniqueOrThrow({
      where: { id: 'JUNCTION_A' },
      include: { state: true },
    });
    expect(junction).toMatchObject({
      name: 'Junction A',
      yellowMs: 5000,
      allRedMs: 2000,
      // The actual signal state is not the seed's concern: any backend started against this
      // database (startup TICK) legitimately commands and confirms ALL_RED for JUNCTION_A.
      state: { desiredAspect: 'ALL_RED' },
    });
    expect(
      await prisma.auditLog.findMany({
        where: { junctionId: 'JUNCTION_A', eventType: 'JUNCTION_CREATED' },
        select: { actor: true },
      }),
    ).toEqual([{ actor: 'seed' }]);
  });
});
