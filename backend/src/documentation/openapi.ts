import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  type ResponseConfig,
} from '@asteasolutions/zod-to-openapi';

import { ErrorResponseSchema, HealthResponseSchema } from '../api/validators/common.schemas.js';
import {
  ControllerAckRequestSchema,
  ControllerAckResponseSchema,
  SimulatorParamsSchema,
  SimulatorStateSchema,
  SimulatorUpdateSchema,
} from '../api/validators/controller.schemas.js';
import {
  OperatorCommandRequestSchema,
  OperatorCommandResponseSchema,
} from '../api/validators/command.schemas.js';
import { HistoryQuerySchema, HistoryResponseSchema } from '../api/validators/history.schemas.js';
import {
  CreateJunctionRequestSchema,
  JunctionIdParamsSchema,
  JunctionListResponseSchema,
  JunctionSnapshotSchema,
} from '../api/validators/junction.schemas.js';
import {
  TelemetryEventRequestSchema,
  TelemetryEventResponseSchema,
} from '../api/validators/telemetry.schemas.js';

type OpenApiDocument = ReturnType<OpenApiGeneratorV31['generateDocument']>;

function errorResponse(description: string, code: string): ResponseConfig {
  return {
    description,
    content: {
      'application/json': {
        schema: ErrorResponseSchema,
        example: {
          error: { code, message: description, request_id: '0f8e4c1a-6c2b-4f7e-9d55-2b1f1f2a9c3d' },
        },
      },
    },
  };
}

const databaseUnavailable = errorResponse(
  'The database is temporarily unavailable; retry later',
  'SERVICE_UNAVAILABLE',
);

const requestIdHeader = {
  'X-Request-Id': {
    description: 'Request correlation id (echoes a valid incoming X-Request-Id)',
    schema: { type: 'string' as const },
  },
};

/**
 * Builds the OpenAPI 3.1 document from the same Zod schemas that validate requests, so the
 * documentation cannot drift from the implementation (API-009). Only implemented endpoints
 * are registered.
 */
export function buildOpenApiDocument(): OpenApiDocument {
  const registry = new OpenAPIRegistry();

  registry.registerPath({
    method: 'get',
    path: '/api/health',
    tags: ['System'],
    summary: 'Service health including database readiness',
    responses: {
      200: {
        description: 'Service and database are available',
        headers: requestIdHeader,
        content: { 'application/json': { schema: HealthResponseSchema } },
      },
      503: {
        description: 'A dependency (the database) is unavailable',
        headers: requestIdHeader,
        content: {
          'application/json': {
            schema: HealthResponseSchema,
            example: { status: 'unavailable', checks: { database: 'down' } },
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/junctions',
    tags: ['Junctions'],
    summary: 'List all junctions (summary view, ordered by id)',
    responses: {
      200: {
        description: 'All junctions',
        headers: requestIdHeader,
        content: { 'application/json': { schema: JunctionListResponseSchema } },
      },
      503: databaseUnavailable,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/junctions',
    tags: ['Junctions'],
    summary: 'Create and configure a junction',
    description:
      'Creates a junction in its fail-safe initial state: mode AUTOMATIC, desired ALL_RED, ' +
      'actual UNKNOWN until the controller confirms. Clearance times may only be raised above ' +
      'the safety minimums (yellow 5000 ms, all-red 2000 ms). The creation is audited.',
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: CreateJunctionRequestSchema } },
      },
    },
    responses: {
      201: {
        description: 'Junction created',
        headers: {
          ...requestIdHeader,
          Location: { description: 'URL of the new junction', schema: { type: 'string' } },
        },
        content: { 'application/json': { schema: JunctionSnapshotSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      409: errorResponse('Junction JUNCTION_B already exists', 'JUNCTION_ALREADY_EXISTS'),
      413: errorResponse('Request body exceeds the 16 KB limit', 'PAYLOAD_TOO_LARGE'),
      415: errorResponse('Content-Type must be application/json', 'UNSUPPORTED_MEDIA_TYPE'),
      503: databaseUnavailable,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/junctions/{junctionId}',
    tags: ['Junctions'],
    summary: 'Current state snapshot of one junction',
    request: { params: JunctionIdParamsSchema },
    responses: {
      200: {
        description: 'Junction snapshot',
        headers: requestIdHeader,
        content: { 'application/json': { schema: JunctionSnapshotSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
      503: databaseUnavailable,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/junctions/{junctionId}/history',
    tags: ['Audit'],
    summary: 'Audit history of a junction (newest first, keyset pagination)',
    description:
      'Every state-relevant fact with the reason in `details`. Filter by `event_type` ' +
      '(comma-separated), `direction`, `mode` and time range; follow `next_cursor` for older ' +
      'entries. The audit log is append-only.',
    request: { params: JunctionIdParamsSchema, query: HistoryQuerySchema },
    responses: {
      200: {
        description: 'One page of history',
        headers: requestIdHeader,
        content: { 'application/json': { schema: HistoryResponseSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
      503: databaseUnavailable,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/telemetry/events',
    tags: ['Telemetry'],
    summary: 'Ingest a vehicle arrival or clearance',
    description:
      'Idempotent by `event_id`: resending the same event returns the stored outcome with ' +
      '`duplicate: true`; reusing an `event_id` with a different payload is a 409. Events for ' +
      'one junction are processed strictly one at a time. Sequence numbers are per vehicle and ' +
      'junction: an event not newer than the last one seen is `IGNORED_STALE`. Queues never go ' +
      'below zero.',
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: TelemetryEventRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Event processed (or a duplicate replayed)',
        headers: requestIdHeader,
        content: { 'application/json': { schema: TelemetryEventResponseSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
      409: errorResponse(
        'Event evt-0001 was already received with a different payload (EVENT_ID_CONFLICT), or ' +
          'the vehicle is already active elsewhere (VEHICLE_STATE_CONFLICT)',
        'EVENT_ID_CONFLICT',
      ),
      413: errorResponse('Request body exceeds the 16 KB limit', 'PAYLOAD_TOO_LARGE'),
      415: errorResponse('Content-Type must be application/json', 'UNSUPPORTED_MEDIA_TYPE'),
      503: errorResponse(
        'The junction is busy (SERVICE_BUSY) or the database is unavailable (SERVICE_UNAVAILABLE)',
        'SERVICE_BUSY',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/controller/ack',
    tags: ['Controller'],
    summary: 'Controller feedback: ACK / NACK of a command, or OFFLINE / ONLINE',
    description:
      'ACK means the command was executed; the clearance hold starts at receipt. NACK, a missing ' +
      'ACK within 3 s, OFFLINE, or reported signals that conflict with each other or with the ' +
      'command put the junction into DEGRADED with a fail-safe descent to ALL_RED. Feedback for a ' +
      'command that is no longer pending is audited and ignored (IGNORED_LATE / IGNORED_STALE). ' +
      'With delay_ms the feedback is applied later (202).',
    request: {
      body: {
        required: true,
        content: { 'application/json': { schema: ControllerAckRequestSchema } },
      },
    },
    responses: {
      200: {
        description: 'Feedback handled',
        headers: requestIdHeader,
        content: { 'application/json': { schema: ControllerAckResponseSchema } },
      },
      202: {
        description: 'Feedback scheduled (delay_ms)',
        headers: requestIdHeader,
        content: { 'application/json': { schema: ControllerAckResponseSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Command 6f1c... was never issued', 'UNKNOWN_COMMAND'),
      409: errorResponse(
        'Command 6f1c... does not belong to junction JUNCTION_B',
        'COMMAND_JUNCTION_MISMATCH',
      ),
      503: databaseUnavailable,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/controller/simulator/{junctionId}',
    tags: ['Controller'],
    summary: 'Simulated controller settings and recently received commands',
    request: { params: SimulatorParamsSchema },
    responses: {
      200: {
        description: 'Simulator state',
        headers: requestIdHeader,
        content: { 'application/json': { schema: SimulatorStateSchema } },
      },
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/controller/simulator/{junctionId}',
    tags: ['Controller'],
    summary:
      'Configure the simulated controller (AUTO_ACK / MANUAL_ACK, online, failure injection)',
    request: {
      params: SimulatorParamsSchema,
      body: { required: true, content: { 'application/json': { schema: SimulatorUpdateSchema } } },
    },
    responses: {
      200: {
        description: 'Updated simulator state',
        headers: requestIdHeader,
        content: { 'application/json': { schema: SimulatorStateSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/junctions/{junctionId}/commands',
    tags: ['Operator'],
    summary: 'Operator command: MANUAL_GREEN_REQUEST or RETURN_TO_AUTOMATIC',
    description:
      'Intents only: the safety kernel still enforces yellow >= 5 s and all-red >= 2 s. ' +
      'MANUAL_GREEN_REQUEST holds an axis green for duration_seconds (re-sending the same axis ' +
      'refreshes the expiry). Rejected with 409 EMERGENCY_ACTIVE, JUNCTION_DEGRADED or ' +
      'MANUAL_TRANSITION_IN_PROGRESS. RETURN_TO_AUTOMATIC ends manual control, cancels a ' +
      'suspended override during an emergency, or resets a fault (409 ' +
      'RECOVERY_PRECONDITIONS_NOT_MET until the controller is ONLINE and ALL_RED is confirmed). ' +
      'Idempotent by command_id.',
    request: {
      params: JunctionIdParamsSchema,
      body: {
        required: true,
        content: { 'application/json': { schema: OperatorCommandRequestSchema } },
      },
    },
    responses: {
      202: {
        description: 'Command accepted (or an identical command replayed)',
        headers: requestIdHeader,
        content: { 'application/json': { schema: OperatorCommandResponseSchema } },
      },
      400: errorResponse('Request validation failed', 'VALIDATION_ERROR'),
      404: errorResponse('Junction JUNCTION_Z was not found', 'JUNCTION_NOT_FOUND'),
      409: errorResponse('An emergency vehicle has priority', 'EMERGENCY_ACTIVE'),
      503: databaseUnavailable,
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Factory Floor Traffic & Bay Interlock System API',
      version: '0.7.0',
      description:
        'Event-driven signal control for internal factory junctions. Clients submit intents ' +
        'and telemetry only; the backend decides signal phases and enforces safety interlocks. ' +
        'Every error uses the ErrorResponse envelope.',
    },
    tags: [
      { name: 'System', description: 'Operational endpoints' },
      { name: 'Junctions', description: 'Junction configuration and state' },
      { name: 'Telemetry', description: 'Vehicle arrivals and clearances' },
      { name: 'Audit', description: 'Append-only history' },
      { name: 'Operator', description: 'Manual override and fault reset' },
      {
        name: 'Controller',
        description: 'Signal controller feedback and the simulated controller',
      },
    ],
  });
}
