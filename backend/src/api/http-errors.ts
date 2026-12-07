import type { z } from 'zod';

import type { ErrorCode, ErrorDetail } from './validators/common.schemas.js';

/** A failure the transport layer already knows how to answer (status + stable code). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export type RequestLocation = ErrorDetail['location'];

/** Parses one part of the request; throws a 400 VALIDATION_ERROR listing every problem. */
export function parseRequest<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
  location: RequestLocation,
): z.infer<Schema> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  const details = result.error.issues.map((issue) => ({
    location,
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }));
  throw new HttpError(400, 'VALIDATION_ERROR', 'Request validation failed', details);
}
