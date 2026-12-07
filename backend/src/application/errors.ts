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

/** Input that is well-formed but breaks a domain rule; reported field by field (HTTP 400). */
export class DomainValidationError extends ApplicationError {
  readonly code = 'VALIDATION_ERROR';

  constructor(
    message: string,
    readonly fields: readonly InvalidField[],
  ) {
    super(message);
  }
}

/**
 * Junction configuration that breaks a domain rule. HTTP requests are rejected earlier by
 * schema validation; this guards every other caller (seed, scripts, future use cases).
 */
export class InvalidJunctionConfigurationError extends DomainValidationError {
  constructor(fields: readonly InvalidField[]) {
    super('Junction configuration is invalid', fields);
  }
}

/** The per-junction work queue is full; the client should retry later (HTTP 503). */
export class ServiceBusyError extends ApplicationError {
  readonly code = 'SERVICE_BUSY';

  constructor(readonly junctionId: string) {
    super(`Junction ${junctionId} is busy; retry later`);
  }
}

/** Controller feedback names a command the system never issued (ED-015, HTTP 404). */
export class UnknownCommandError extends ApplicationError {
  readonly code = 'UNKNOWN_COMMAND';

  constructor(readonly commandId: string) {
    super(`Command ${commandId} was never issued`);
  }
}

/** Controller feedback names a command that belongs to another junction (ED-015, HTTP 409). */
export class CommandJunctionMismatchError extends ApplicationError {
  readonly code = 'COMMAND_JUNCTION_MISMATCH';

  constructor(
    readonly commandId: string,
    readonly junctionId: string,
  ) {
    super(`Command ${commandId} does not belong to junction ${junctionId}`);
  }
}

/** The same operator command_id was already used for a different command (MAN-006, HTTP 409). */
export class CommandIdConflictError extends ApplicationError {
  readonly code = 'COMMAND_ID_CONFLICT';

  constructor(readonly commandId: string) {
    super(`Command ${commandId} was already submitted with a different payload`);
  }
}

/** The same event_id was already used for a different payload (ED-009, HTTP 409). */
export class EventIdConflictError extends ApplicationError {
  readonly code = 'EVENT_ID_CONFLICT';

  constructor(readonly eventId: string) {
    super(`Event ${eventId} was already received with a different payload`);
  }
}
