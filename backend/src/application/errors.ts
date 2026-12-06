/**
 * Application-level failures. Each carries a stable machine-readable `code`; the transport
 * layer decides how it is represented (HTTP status, error envelope).
 */
export abstract class ApplicationError extends Error {
  abstract readonly code: string;

  protected constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** A required dependency (the database) cannot be reached; the request may be retried later. */
export class DependencyUnavailableError extends ApplicationError {
  readonly code = 'SERVICE_UNAVAILABLE';

  constructor(dependency: string, options?: ErrorOptions) {
    super(`The ${dependency} is temporarily unavailable; retry later`, options);
  }
}

export class JunctionAlreadyExistsError extends ApplicationError {
  readonly code = 'JUNCTION_ALREADY_EXISTS';

  constructor(readonly junctionId: string) {
    super(`Junction ${junctionId} already exists`);
  }
}

export class JunctionNotFoundError extends ApplicationError {
  readonly code = 'JUNCTION_NOT_FOUND';

  constructor(readonly junctionId: string) {
    super(`Junction ${junctionId} was not found`);
  }
}

export interface InvalidField {
  readonly path: string;
  readonly message: string;
}

/**
 * Input that breaks a domain rule. HTTP requests are rejected earlier by schema validation;
 * this guards every other caller (seed, scripts, future use cases).
 */
export class InvalidJunctionConfigurationError extends ApplicationError {
  readonly code = 'VALIDATION_ERROR';

  constructor(readonly fields: readonly InvalidField[]) {
    super('Junction configuration is invalid');
  }
}
