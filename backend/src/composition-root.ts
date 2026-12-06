import type { Express } from 'express';

import { createApp } from './app.js';
import { CreateJunction } from './application/use-cases/create-junction.js';
import { GetJunction } from './application/use-cases/get-junction.js';
import { ListJunctions } from './application/use-cases/list-junctions.js';
import type { Env } from './config/env.js';
import { DatabaseReadinessProbe } from './infrastructure/database/database-readiness-probe.js';
import { createPrismaClient, type PrismaClient } from './infrastructure/database/prisma-client.js';
import type { Logger } from './infrastructure/logging/logger.js';
import { PrismaJunctionRepository } from './infrastructure/repositories/prisma-junction-repository.js';

export interface Application {
  readonly app: Express;
  readonly prisma: PrismaClient;
}

/** Wires infrastructure, use cases and HTTP together. The only place that knows every layer. */
export function buildApplication(env: Env, logger: Logger): Application {
  const prisma = createPrismaClient({
    connectionString: env.DATABASE_URL,
    poolMax: env.DATABASE_POOL_MAX,
  });
  const junctions = new PrismaJunctionRepository(prisma);

  const app = createApp({
    logger,
    corsOrigins: env.CORS_ORIGIN,
    readinessProbes: [new DatabaseReadinessProbe(prisma)],
    junctions: {
      createJunction: new CreateJunction(junctions),
      getJunction: new GetJunction(junctions),
      listJunctions: new ListJunctions(junctions),
    },
  });

  return { app, prisma };
}
