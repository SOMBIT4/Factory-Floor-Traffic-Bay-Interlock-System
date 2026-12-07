import { z } from 'zod';

/**
 * Every error code the API can return (API-011). The OpenAPI document lists exactly these, and
 * `tests/architecture/api-contract.test.ts` fails if the code can produce any other.
 */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_JSON',
  'BAD_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'ROUTE_NOT_FOUND',
  'JUNCTION_NOT_FOUND',
  'UNKNOWN_COMMAND',
  'JUNCTION_ALREADY_EXISTS',
  'EVENT_ID_CONFLICT',
  'VEHICLE_STATE_CONFLICT',
  'COMMAND_ID_CONFLICT',
  'COMMAND_JUNCTION_MISMATCH',
  'EMERGENCY_ACTIVE',
  'JUNCTION_DEGRADED',
  'MANUAL_TRANSITION_IN_PROGRESS',
  'RECOVERY_PRECONDITIONS_NOT_MET',
  'SERVICE_UNAVAILABLE',
  'SERVICE_BUSY',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}

/** Every error response uses this envelope (API-011). Stack traces and SQL never appear here. */
export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: z.enum(ERROR_CODES).meta({
        description: 'Stable machine-readable error code (complete list)',
        example: 'VALIDATION_ERROR',
      }),
      message: z.string().meta({ description: 'Human-readable summary' }),
      details: z
        .array(
          z.object({
            location: z.enum(['body', 'params', 'query']),
            path: z.string().meta({ example: 'config.yellow_ms' }),
            message: z.string(),
          }),
        )
        .optional()
        .meta({ description: 'Field-level problems (validation errors only)' }),
      request_id: z.string().meta({
        description: 'Correlates the response with server logs (also in the X-Request-Id header)',
        example: '0f8e4c1a-6c2b-4f7e-9d55-2b1f1f2a9c3d',
      }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
export type ErrorDetail = NonNullable<ErrorResponse['error']['details']>[number];

export const HealthResponseSchema = z
  .object({
    status: z.enum(['ok', 'unavailable']),
    checks: z.record(z.string(), z.enum(['up', 'down'])).meta({ example: { database: 'up' } }),
  })
  .meta({ id: 'HealthResponse' });

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
