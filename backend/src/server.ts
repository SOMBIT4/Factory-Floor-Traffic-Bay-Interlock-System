import type { Server } from 'node:http';

import { buildApplication } from './composition-root.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './infrastructure/logging/logger.js';

const env = loadEnv();
const logger = createLogger(env);
const application = buildApplication(env, logger);
const { app, prisma } = application;

let server: Server | undefined;
let shuttingDown = false;

/**
 * Startup order (ED-018): crash recovery for every junction first, THEN accept traffic. No
 * request can observe or change a junction before its unconfirmed state has been discarded
 * and its fail-safe descent started. If recovery cannot run at all (database unreachable) the
 * process exits non-zero and Docker's restart policy tries again.
 */
async function main(): Promise<void> {
  logger.info('crash recovery started');
  await application.start();
  logger.info('crash recovery complete; accepting traffic');

  server = app.listen(env.PORT, env.HOST, () => {
    logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, 'server listening');
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.fatal({ code: error.code, message: error.message }, 'server failed to start');
    process.exit(1);
  });
}

/**
 * Graceful shutdown: stop timers, stop accepting connections, let in-flight requests finish,
 * close the database pool, then exit. A hard deadline guarantees the container stops even if a
 * connection hangs. (A crash skips all of this; recovery on the next start handles it.)
 */
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutdown started');

  const forceExit = setTimeout(() => {
    logger.error(
      { timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
      'shutdown deadline exceeded, forcing exit',
    );
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  application.stop();
  const closeDatabase = (closeError?: Error) => {
    void prisma
      .$disconnect()
      .then(() => {
        if (closeError) {
          logger.error({ message: closeError.message }, 'error while closing the HTTP server');
          process.exit(1);
        }
        logger.info('shutdown complete');
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error({ message: String(error) }, 'error while closing the database pool');
        process.exit(1);
      });
  };
  if (server) {
    server.close(closeDatabase);
    server.closeIdleConnections();
  } else {
    closeDatabase();
  }
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

main().catch((error: unknown) => {
  logger.fatal({ err: error }, 'startup failed');
  process.exit(1);
});
