import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import { errorHandler, notFoundHandler } from './api/middleware/error-handling.js';
import { REQUEST_ID_HEADER, requestLogging } from './api/middleware/request-logging.js';
import {
  controllerRouter,
  type ControllerRouteDependencies,
} from './api/routes/controller.routes.js';
import { commandRouter } from './api/routes/command.routes.js';
import { docsRouter } from './api/routes/docs.routes.js';
import { healthRouter } from './api/routes/health.routes.js';
import { historyRouter } from './api/routes/history.routes.js';
import { junctionRouter, type JunctionUseCases } from './api/routes/junction.routes.js';
import { telemetryRouter } from './api/routes/telemetry.routes.js';
import type { ReadinessProbe } from './application/ports/readiness-probe.js';
import type { GetJunctionHistory } from './application/use-cases/get-junction-history.js';
import type { IngestTelemetryEvent } from './application/use-cases/ingest-telemetry-event.js';
import { buildOpenApiDocument } from './documentation/openapi.js';
import type { Logger } from './infrastructure/logging/logger.js';

export interface AppDependencies {
  readonly logger: Logger;
  readonly corsOrigins: readonly string[];
  readonly readinessProbes: readonly ReadinessProbe[];
  readonly junctions: JunctionUseCases;
  readonly ingestTelemetry: IngestTelemetryEvent;
  readonly junctionHistory: GetJunctionHistory;
  readonly controller: ControllerRouteDependencies;
}

/** JSON bodies are small intents and telemetry events; anything larger is rejected with 413. */
export const JSON_BODY_LIMIT = '16kb';

/** Builds the HTTP application. All collaborators are injected (see composition-root.ts). */
export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(requestLogging(deps.logger));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // The API is served over plain HTTP on localhost; do not force HTTPS for Swagger UI assets.
          upgradeInsecureRequests: null,
        },
      },
      // The operator console (another localhost port) is same-site.
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(
    cors({
      origin: [...deps.corsOrigins],
      methods: ['GET', 'POST', 'PUT'],
      allowedHeaders: ['Content-Type', REQUEST_ID_HEADER],
      exposedHeaders: [REQUEST_ID_HEADER, 'Location'],
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.use(docsRouter(buildOpenApiDocument()));
  app.use('/api', healthRouter(deps.readinessProbes));
  app.use('/api/junctions', junctionRouter(deps.junctions));
  app.use('/api/junctions', historyRouter(deps.junctionHistory));
  app.use('/api/junctions', commandRouter(deps.controller.control));
  app.use('/api/telemetry', telemetryRouter(deps.ingestTelemetry));
  app.use('/api/controller', controllerRouter(deps.controller));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
