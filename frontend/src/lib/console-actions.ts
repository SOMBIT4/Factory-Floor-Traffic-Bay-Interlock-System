'use client';

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { queryKeys } from '@/lib/api/hooks';
import type {
  Direction,
  JunctionSnapshot,
  TelemetryEventRequest,
  VehicleType,
} from '@/lib/api/schemas';

/** Unique ids for events and commands (idempotency keys on the backend). */
export function newId(): string {
  return crypto.randomUUID();
}

const VEHICLE_PREFIX: Record<VehicleType, string> = {
  TRUCK: 'TRUCK',
  FORKLIFT: 'FORK',
  EMPLOYEE_VEHICLE: 'CAR',
  EMERGENCY: 'EMRG',
};

/** A readable, unique vehicle id such as `TRUCK-3f9a1c`. */
export function newVehicleId(type: VehicleType): string {
  return `${VEHICLE_PREFIX[type]}-${newId().slice(0, 6)}`;
}

/**
 * The backend's current time, estimated from the last snapshot (server_time + time since it
 * arrived). Device timestamps use it, so a PC clock running ahead can never trip the backend's
 * "more than 60 s in the future" rule.
 */
export function serverNowIso(queryClient: QueryClient, junctionId: string): string {
  const state = queryClient.getQueryState<JunctionSnapshot>(queryKeys.snapshot(junctionId));
  if (!state?.data) return new Date().toISOString();
  const serverTime = Date.parse(state.data.server_time);
  return new Date(serverTime + Math.max(0, Date.now() - state.dataUpdatedAt)).toISOString();
}

export function arrivalEvent(options: {
  junctionId: string;
  vehicleId: string;
  vehicleType: VehicleType;
  direction: Direction;
  timestamp: string;
  eventId?: string;
}): TelemetryEventRequest {
  return {
    event_id: options.eventId ?? newId(),
    event_type: 'VEHICLE_ARRIVED',
    junction_id: options.junctionId,
    vehicle_id: options.vehicleId,
    vehicle_type: options.vehicleType,
    direction: options.direction,
    sequence_no: 1,
    timestamp: options.timestamp,
  };
}

/** Sequence 2: always newer than the arrival (sequence 1) sent by this console. */
export function clearanceEvent(options: {
  junctionId: string;
  vehicleId: string;
  vehicleType: VehicleType;
  direction: Direction;
  timestamp: string;
}): TelemetryEventRequest {
  return {
    event_id: newId(),
    event_type: 'VEHICLE_CLEARED',
    junction_id: options.junctionId,
    vehicle_id: options.vehicleId,
    vehicle_type: options.vehicleType,
    direction: options.direction,
    sequence_no: 2,
    timestamp: options.timestamp,
  };
}

/**
 * A console action: runs once (no automatic retry, so a command is never sent twice by
 * accident), then refreshes the live view immediately instead of waiting for the next poll.
 */
export function useConsoleAction<TVariables, TResult>(
  junctionId: string,
  action: (variables: TVariables) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    retry: false,
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.snapshot(junctionId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.simulator(junctionId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.junctions }),
      ]);
    },
  });
}
