import type { z } from 'zod';

import { ErrorEnvelopeSchema, type ErrorDetail } from './schemas';

/** Inlined at build time (NEXT_PUBLIC_*). Must be reachable from the browser. */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000'
).replace(/\/$/, '');

export const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Why a request failed:
 * - `http`: the backend answered with its error envelope (code, message, request id);
 * - `unreachable`: no answer at all (backend down, network, CORS, timeout);
 * - `contract`: the backend answered, but not in the documented shape.
 */
export type ApiErrorKind = 'http' | 'unreachable' | 'contract';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | undefined;
  readonly code: string;
  readonly details: ErrorDetail[];
  readonly requestId: string | undefined;

  constructor(options: {
    kind: ApiErrorKind;
    message: string;
    code: string;
    status?: number;
    details?: ErrorDetail[];
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.kind = options.kind;
    this.code = options.code;
    this.status = options.status;
    this.details = options.details ?? [];
    this.requestId = options.requestId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  body?: unknown;
  /** Statuses (besides 2xx) whose body is parsed with the success schema, e.g. 503 for health. */
  acceptStatuses?: number[];
  signal?: AbortSignal;
}

/**
 * The single way the console talks to the backend. Every response is parsed with the given
 * schema; every failure becomes an `ApiError`.
 */
export async function apiFetch<T>(
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: options.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal,
      cache: 'no-store',
    });
  } catch {
    // fetch only rejects when no HTTP answer arrived (network, CORS, abort, timeout).
    const timedOut = timeout.aborted;
    throw new ApiError({
      kind: 'unreachable',
      code: timedOut ? 'TIMEOUT' : 'UNREACHABLE',
      message: timedOut
        ? `The backend did not answer within ${String(REQUEST_TIMEOUT_MS / 1000)} s.`
        : `Cannot reach the backend at ${API_BASE_URL}.`,
    });
  }

  const body: unknown = await response.json().catch(() => undefined);

  if (response.ok || options.acceptStatuses?.includes(response.status)) {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError({
        kind: 'contract',
        code: 'UNEXPECTED_RESPONSE',
        status: response.status,
        message: 'The backend answered in an unexpected format.',
      });
    }
    return parsed.data;
  }

  const envelope = ErrorEnvelopeSchema.safeParse(body);
  if (envelope.success) {
    const { code, message, details, request_id } = envelope.data.error;
    throw new ApiError({
      kind: 'http',
      status: response.status,
      code,
      message,
      details,
      requestId: request_id,
    });
  }
  throw new ApiError({
    kind: 'contract',
    status: response.status,
    code: 'UNEXPECTED_RESPONSE',
    message: `The backend answered ${String(response.status)} without an error description.`,
  });
}
