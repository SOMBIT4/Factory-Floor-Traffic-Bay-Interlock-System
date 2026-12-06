import { buildApplication } from './composition-root.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './infrastructure/logging/logger.js';

const env = loadEnv();
const logger = createLogger(env);
const application = buildApplication(env, logger);
const { app, prisma } = application;

const server = app.listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, 'server listening');
  // Startup: every junction gets one TICK (initial ALL_RED, overdue deadlines), then the sweep.
  application.start().catch((error: unknown) => {
    logger.error({ err: error }, 'control startup failed');
  });
});

server.on('error', (error: NodeJS.ErrnoException) => {
  logger.fatal({ code: error.code, message: error.message }, 'server failed to start');
  process.exit(1);
});

let shuttingDown = false;

/**
 * Graceful shutdown: stop accepting connections, let in-flight requests finish, close the
 * database pool, then exit. A hard deadline guarantees the container stops even if a
 * connection hangs.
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
  server.close((closeError) => {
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
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
