import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';

import { ApplicationError, DomainValidationError } from '../../application/errors.js';
import { HttpError } from '../http-errors.js';
import { isErrorCode, type ErrorDetail, type ErrorResponse } from '../validators/common.schemas.js';
import { requestIdOf } from './request-logging.js';

/** HTTP status for each application error code. Unlisted codes are treated as server faults. */
const APPLICATION_ERROR_STATUS: Readonly<Record<string, number>> = {
  VALIDATION_ERROR: 400,
  JUNCTION_NOT_FOUND: 404,
  UNKNOWN_COMMAND: 404,
  JUNCTION_ALREADY_EXISTS: 409,
  EVENT_ID_CONFLICT: 409,
  COMMAND_ID_CONFLICT: 409,
  COMMAND_JUNCTION_MISMATCH: 409,
  SERVICE_UNAVAILABLE: 503,
  SERVICE_BUSY: 503,
};

/** Errors raised by express.json() (body-parser) carry a `type` and a 4xx `status`. */
interface BodyParserError {
  type: string;
  status: number;
}

function isBodyParserError(error: unknown): error is BodyParserError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    typeof error.type === 'string' &&
    'status' in error &&
    typeof error.status === 'number'
  );
}

function fromBodyParser(error: BodyParserError): HttpError {
  switch (error.type) {
    case 'entity.parse.failed':
      return new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    case 'entity.too.large':
      return new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds the 16 KB limit');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported content encoding');
    default:
      return error.status >= 400 && error.status < 500
        ? new HttpError(error.status, 'BAD_REQUEST', 'The request could not be read')
        : new HttpError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
}

function toHttpError(error: unknown): HttpError | undefined {
  if (error instanceof HttpError) return error;
  if (error instanceof DomainValidationError) {
    // DomainValidationError.code is always VALIDATION_ERROR.
    const details: ErrorDetail[] = error.fields.map((field) => ({
      location: 'body',
      path: field.path,
      message: field.message,
    }));
    return new HttpError(400, 'VALIDATION_ERROR', error.message, details);
  }
  if (error instanceof ApplicationError) {
    const status = APPLICATION_ERROR_STATUS[error.code];
    // An application code without a documented HTTP mapping is treated as a server fault.
    return status === undefined || !isErrorCode(error.code)
      ? undefined
      : new HttpError(status, error.code, error.message);
  }
  if (isBodyParserError(error)) return fromBodyParser(error);
  return undefined;
}

function send(req: Request, res: Response, error: HttpError): void {
  const body: ErrorResponse = {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      request_id: requestIdOf(req),
    },
  };
  res.status(error.status).json(body);
}

/** Unknown routes get a JSON 404 in the standard envelope instead of Express's HTML page. */
export const notFoundHandler: RequestHandler = (req, res) => {
  send(req, res, new HttpError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));
};

/** Rejects request bodies that are present but not JSON (an absent body is left to validation). */
export const requireJsonBody: RequestHandler = (req, _res, next) => {
  const emptyBody = req.headers['content-length'] === '0';
  if (!emptyBody && req.is('application/json') === false) {
    next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json'));
    return;
  }
  next();
};

/**
 * Last middleware. Known errors map to their status and code; anything else becomes a generic
 * 500. Stack traces, SQL and driver messages are logged (via pino-http) but never returned.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const known = toHttpError(error);
  if (!known || known.status >= 500) {
    // pino-http attaches res.err (with stack and cause) to the request's completion log line.
    res.err = error instanceof Error ? error : new Error(String(error));
  }
  // Known errors keep their own safe message; everything else is a generic 500.
  send(req, res, known ?? new HttpError(500, 'INTERNAL_ERROR', 'An unexpected error occurred'));
};
