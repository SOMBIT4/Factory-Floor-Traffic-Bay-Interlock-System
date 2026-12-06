import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

const env = loadEnv();
const app = createApp();

const server = app.listen(env.PORT, env.HOST, () => {
  console.info(`[server] listening on http://${env.HOST}:${String(env.PORT)} (${env.NODE_ENV})`);
});

server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(`[server] failed to start: ${error.code ?? ''} ${error.message}`);
  process.exit(1);
});

let shuttingDown = false;

/**
 * Graceful shutdown: stop accepting new connections, let in-flight requests finish,
 * then exit. A hard deadline guarantees the container stops even if a connection hangs.
 */
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`[server] ${signal} received, shutting down`);

  const forceExit = setTimeout(() => {
    console.error(`[server] shutdown exceeded ${String(env.SHUTDOWN_TIMEOUT_MS)}ms, forcing exit`);
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  server.close((error) => {
    if (error) {
      console.error(`[server] error while closing: ${error.message}`);
      process.exit(1);
    }
    console.info('[server] shutdown complete');
    process.exit(0);
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
