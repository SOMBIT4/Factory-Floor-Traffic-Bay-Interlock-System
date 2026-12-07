import { apiFetch } from './client';
import {
  ControllerAckResponseSchema,
  CreatedJunctionSchema,
  HistoryResponseSchema,
  type HistoryFilters,
  OperatorCommandResponseSchema,
  SimulatorStateSchema,
  TelemetryEventResponseSchema,
  type ControllerAckRequest,
  type OperatorCommandRequest,
  type SimulatorUpdate,
  type TelemetryEventRequest,
  HealthResponseSchema,
  JunctionListResponseSchema,
  JunctionSnapshotSchema,
  type CreateJunctionRequest,
} from './schemas';

export function getHealth(signal?: AbortSignal) {
  return apiFetch('/api/health', HealthResponseSchema, { acceptStatuses: [503], signal });
}

export async function listJunctions(signal?: AbortSignal) {
  const { junctions } = await apiFetch('/api/junctions', JunctionListResponseSchema, { signal });
  return junctions;
}

export function createJunction(request: CreateJunctionRequest) {
  return apiFetch('/api/junctions', CreatedJunctionSchema, { method: 'POST', body: request });
}

export function getJunctionSnapshot(junctionId: string, signal?: AbortSignal) {
  return apiFetch(`/api/junctions/${encodeURIComponent(junctionId)}`, JunctionSnapshotSchema, {
    signal,
  });
}

export function sendTelemetry(request: TelemetryEventRequest) {
  return apiFetch('/api/telemetry/events', TelemetryEventResponseSchema, {
    method: 'POST',
    body: request,
  });
}

export function sendOperatorCommand(junctionId: string, request: OperatorCommandRequest) {
  return apiFetch(
    `/api/junctions/${encodeURIComponent(junctionId)}/commands`,
    OperatorCommandResponseSchema,
    { method: 'POST', body: request },
  );
}

export function sendControllerFeedback(request: ControllerAckRequest) {
  return apiFetch('/api/controller/ack', ControllerAckResponseSchema, {
    method: 'POST',
    body: request,
  });
}

export function getSimulator(junctionId: string, signal?: AbortSignal) {
  return apiFetch(
    `/api/controller/simulator/${encodeURIComponent(junctionId)}`,
    SimulatorStateSchema,
    { signal },
  );
}

export function updateSimulator(junctionId: string, update: SimulatorUpdate) {
  return apiFetch(
    `/api/controller/simulator/${encodeURIComponent(junctionId)}`,
    SimulatorStateSchema,
    { method: 'PUT', body: update },
  );
}

export const HISTORY_PAGE_SIZE = 50;

/** Query string for the history endpoint; empty filters are left out. */
export function historyQuery(filters: HistoryFilters, cursor?: string): string {
  const params = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
  for (const key of ['event_type', 'direction', 'mode', 'from', 'to'] as const) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

export function getHistory(
  junctionId: string,
  filters: HistoryFilters,
  cursor?: string,
  signal?: AbortSignal,
) {
  return apiFetch(
    `/api/junctions/${encodeURIComponent(junctionId)}/history?${historyQuery(filters, cursor)}`,
    HistoryResponseSchema,
    { signal },
  );
}
