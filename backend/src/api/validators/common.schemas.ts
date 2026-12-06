import { z } from 'zod';

/** Every error response uses this envelope (API-011). Stack traces and SQL never appear here. */
export const ErrorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().meta({
        description: 'Stable machine-readable error code',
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
