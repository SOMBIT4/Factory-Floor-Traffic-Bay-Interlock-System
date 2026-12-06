import express, { type Express } from 'express';

/**
 * Builds the HTTP application without binding a port, so tests can exercise it
 * in-process with Supertest and the server entry point owns the network lifecycle.
 */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  // Liveness only: reports that the process is up and serving HTTP.
  // Database readiness is added together with the persistence layer.
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  return app;
}
