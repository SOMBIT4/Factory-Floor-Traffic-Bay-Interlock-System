import type { Express } from 'express';

import { createApp } from './app.js';
import { CreateJunction } from './application/use-cases/create-junction.js';
import { GetJunctionHistory } from './application/use-cases/get-junction-history.js';
import { IngestTelemetryEvent } from './application/use-cases/ingest-telemetry-event.js';
import { GetJunction } from './application/use-cases/get-junction.js';
import { ListJunctions } from './application/use-cases/list-junctions.js';
import type { Env } from './config/env.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import { DatabaseReadinessProbe } from './infrastructure/database/database-readiness-probe.js';
import { createPrismaClient, type PrismaClient } from './infrastructure/database/prisma-client.js';
import { InProcessJunctionExecutor } from './infrastructure/executor/in-process-junction-executor.js';
import type { Logger } from './infrastructure/logging/logger.js';
import { PrismaAuditRepository } from './infrastructure/repositories/prisma-audit-repository.js';
import { PrismaJunctionRepository } from './infrastructure/repositories/prisma-junction-repository.js';
import { PrismaTelemetryRepository } from './infrastructure/repositories/prisma-telemetry-repository.js';

export interface Application {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly executor: InProcessJunctionExecutor;
}

/** Wires infrastructure, use cases and HTTP together. The only place that knows every layer. */
export function buildApplication(env: Env, logger: Logger): Application {
  const prisma = createPrismaClient({
    connectionString: env.DATABASE_URL,
    poolMax: env.DATABASE_POOL_MAX,
  });
  const junctions = new PrismaJunctionRepository(prisma);
  // One executor for the whole process: every write path for a junction must share it (ED-017).
  const executor = new InProcessJunctionExecutor();
  const clock = new SystemClock();

  const app = createApp({
    logger,
    corsOrigins: env.CORS_ORIGIN,
    readinessProbes: [new DatabaseReadinessProbe(prisma)],
    junctions: {
      createJunction: new CreateJunction(junctions),
      getJunction: new GetJunction(junctions),
      listJunctions: new ListJunctions(junctions),
    },
    ingestTelemetry: new IngestTelemetryEvent(
      new PrismaTelemetryRepository(prisma),
      executor,
      clock,
    ),
    junctionHistory: new GetJunctionHistory(junctions, new PrismaAuditRepository(prisma)),
  });

  return { app, prisma, executor };
}
