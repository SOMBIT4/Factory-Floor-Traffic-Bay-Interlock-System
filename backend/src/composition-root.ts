import type { Express } from 'express';

import { createApp } from './app.js';
import { JunctionControlService } from './application/control/junction-control-service.js';
import type { Clock } from './application/ports/clock.js';
import type { IdGenerator } from './application/ports/id-generator.js';
import type { Scheduler } from './application/ports/scheduler.js';
import { CreateJunction } from './application/use-cases/create-junction.js';
import { GetJunctionHistory } from './application/use-cases/get-junction-history.js';
import { GetJunction } from './application/use-cases/get-junction.js';
import { IngestTelemetryEvent } from './application/use-cases/ingest-telemetry-event.js';
import { ListJunctions } from './application/use-cases/list-junctions.js';
import type { Env } from './config/env.js';
import { DEFAULT_CONTROL_POLICY } from './domain/control/junction-control-state.js';
import { SystemClock } from './infrastructure/clock/system-clock.js';
import { SimulatedSignalController } from './infrastructure/controller-adapter/simulated-controller.js';
import { DatabaseReadinessProbe } from './infrastructure/database/database-readiness-probe.js';
import { createPrismaClient, type PrismaClient } from './infrastructure/database/prisma-client.js';
import { InProcessJunctionExecutor } from './infrastructure/executor/in-process-junction-executor.js';
import { UuidGenerator } from './infrastructure/ids/uuid-generator.js';
import type { Logger } from './infrastructure/logging/logger.js';
import { PrismaAuditRepository } from './infrastructure/repositories/prisma-audit-repository.js';
import { PrismaControlRepository } from './infrastructure/repositories/prisma-control-repository.js';
import { PrismaJunctionRepository } from './infrastructure/repositories/prisma-junction-repository.js';
import { PrismaTelemetryRepository } from './infrastructure/repositories/prisma-telemetry-repository.js';
import { MaintenanceLoop } from './infrastructure/timers/maintenance-loop.js';
import { TimerScheduler } from './infrastructure/timers/timer-scheduler.js';

/** A scheduler whose wake-ups are delivered to a handler (the control service's TICK). */
export interface WakeupScheduler extends Scheduler {
  setWakeupHandler(handler: (junctionId: string) => Promise<void>): void;
}

/** Test seams: deterministic time, ids and timers. Production uses the real ones. */
export interface ApplicationOverrides {
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  readonly scheduler?: WakeupScheduler;
}

export interface Application {
  readonly app: Express;
  readonly prisma: PrismaClient;
  readonly executor: InProcessJunctionExecutor;
  readonly control: JunctionControlService;
  readonly simulator: SimulatedSignalController;
  readonly scheduler: WakeupScheduler;
  /** Startup: crash recovery for every junction (ED-018), then the periodic safety sweep. */
  start(): Promise<void>;
  /** Stops timers and the sweep (call before closing the database pool). */
  stop(): void;
}

/** How often the outbox / overdue-deadline sweep runs. */
const MAINTENANCE_INTERVAL_MS = 1_000;

/** Wires infrastructure, use cases and HTTP together. The only place that knows every layer. */
export function buildApplication(
  env: Env,
  logger: Logger,
  overrides: ApplicationOverrides = {},
): Application {
  const prisma = createPrismaClient({
    connectionString: env.DATABASE_URL,
    poolMax: env.DATABASE_POOL_MAX,
  });
  const junctions = new PrismaJunctionRepository(prisma);
  // One executor for the whole process: every write path for a junction must share it (ED-017).
  const executor = new InProcessJunctionExecutor();
  const clock = overrides.clock ?? new SystemClock();
  const scheduler = overrides.scheduler ?? new TimerScheduler(clock, logger);
  const simulator = new SimulatedSignalController(scheduler, clock, logger);

  const control = new JunctionControlService({
    repository: new PrismaControlRepository(prisma),
    executor,
    clock,
    ids: overrides.ids ?? new UuidGenerator(),
    scheduler,
    controller: simulator,
    policy: DEFAULT_CONTROL_POLICY,
    logger,
  });
  scheduler.setWakeupHandler((junctionId) => control.tick(junctionId));
  simulator.setFeedbackHandler((feedback) =>
    control.handleFeedback(feedback, { actor: 'simulator' }),
  );
  const maintenance = new MaintenanceLoop(() => control.sweep(), MAINTENANCE_INTERVAL_MS, logger);

  const getJunction = new GetJunction(junctions);
  const app = createApp({
    logger,
    corsOrigins: env.CORS_ORIGIN,
    readinessProbes: [new DatabaseReadinessProbe(prisma)],
    junctions: {
      createJunction: new CreateJunction(junctions),
      getJunction,
      listJunctions: new ListJunctions(junctions),
      clock,
      // A new junction immediately commands its fail-safe ALL_RED (ED-006).
      startJunction: async (junctionId) => {
        await control.apply(junctionId, { type: 'TICK' }, { actor: 'api' });
      },
    },
    ingestTelemetry: new IngestTelemetryEvent(
      new PrismaTelemetryRepository(prisma),
      executor,
      clock,
      // A queue change re-evaluates the schedule through a TICK (executor, after commit).
      (junctionId, at) => {
        scheduler.scheduleWakeup(junctionId, at);
      },
    ),
    junctionHistory: new GetJunctionHistory(junctions, new PrismaAuditRepository(prisma)),
    controller: {
      control,
      simulator,
      junctionExists: (junctionId) => junctions.exists(junctionId),
    },
  });

  return {
    app,
    prisma,
    executor,
    control,
    simulator,
    scheduler,
    async start() {
      // The simulated lights start where the persisted state says they were (ED-018).
      for (const junction of await junctions.list()) {
        const actual = junction.state.actualAspect;
        simulator.restore(junction.id, actual === 'UNKNOWN' ? null : actual);
      }
      await control.recoverAll();
      maintenance.start();
    },
    stop() {
      maintenance.stop();
      scheduler.stop();
    },
  };
}
