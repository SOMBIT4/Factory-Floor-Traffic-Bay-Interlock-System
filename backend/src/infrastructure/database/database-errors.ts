import { DependencyUnavailableError } from '../../application/errors.js';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * Prisma error codes that mean "the database cannot be used right now" rather than "this
 * request is wrong": server unreachable (P1001), connect timeout (P1002), operation timeout
 * (P1008), connection closed by the server (P1017), pool exhausted (P2024), transaction could
 * not be started in time (P2028).
 */
const UNAVAILABLE_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2028']);

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Converts connectivity failures into an application error (HTTP 503); others pass through. */
export function translateDatabaseError(error: unknown): unknown {
  const unavailable =
    (error instanceof Prisma.PrismaClientKnownRequestError && UNAVAILABLE_CODES.has(error.code)) ||
    error instanceof Prisma.PrismaClientInitializationError;
  return unavailable ? new DependencyUnavailableError('database', { cause: error }) : error;
}
