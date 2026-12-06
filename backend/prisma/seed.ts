/**
 * Idempotent seed: ensures Junction A exists (JUN-003).
 *
 * Runs after `prisma migrate deploy` (Compose `migrate` service, or `npm run db:seed`).
 * It goes through the same CreateJunction use case as POST /api/junctions, so defaults,
 * initial state and the JUNCTION_CREATED audit entry are identical. Re-running it changes
 * nothing: an existing junction is left untouched and no second audit entry is written.
 * This is the only place in the codebase that names Junction A (ARC-005).
 */
import { JunctionAlreadyExistsError } from '../src/application/errors.js';
import { CreateJunction } from '../src/application/use-cases/create-junction.js';
import { loadEnv } from '../src/config/env.js';
import { createPrismaClient } from '../src/infrastructure/database/prisma-client.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { PrismaJunctionRepository } from '../src/infrastructure/repositories/prisma-junction-repository.js';

const SEED_JUNCTION = { id: 'JUNCTION_A', name: 'Junction A' } as const;

const env = loadEnv();
const logger = createLogger({ ...env, NODE_ENV: 'production' });
const prisma = createPrismaClient({ connectionString: env.DATABASE_URL, poolMax: 1 });
const junctions = new PrismaJunctionRepository(prisma);

try {
  if (await junctions.findById(SEED_JUNCTION.id)) {
    logger.info({ junctionId: SEED_JUNCTION.id }, 'seed: junction already exists, nothing to do');
  } else {
    await new CreateJunction(junctions).execute(SEED_JUNCTION, { actor: 'seed' });
    logger.info({ junctionId: SEED_JUNCTION.id }, 'seed: junction created');
  }
} catch (error) {
  if (error instanceof JunctionAlreadyExistsError) {
    // Created concurrently by another process between the check and the insert.
    logger.info({ junctionId: SEED_JUNCTION.id }, 'seed: junction already exists, nothing to do');
  } else {
    logger.error({ err: error }, 'seed failed');
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
