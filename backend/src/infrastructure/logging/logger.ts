import { pino, type Logger } from 'pino';

import type { Env } from '../../config/env.js';

export type { Logger };

/**
 * Header and field paths that must never reach the logs. Request bodies are not logged at
 * all; this list covers headers and any object a caller passes to the logger by mistake.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["proxy-authorization"]',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.connectionString',
  '*.databaseUrl',
  'DATABASE_URL',
];

/**
 * Structured JSON logs (one line per event) for containers. In development on the host the
 * output is piped through pino-pretty, a dev dependency that the production image does not have.
 */
export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'factory-traffic-backend' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l' } } }
      : {}),
  });
}
