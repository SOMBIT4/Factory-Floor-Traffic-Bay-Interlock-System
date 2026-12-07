'use client';

import { useSyncExternalStore } from 'react';
import { z } from 'zod';

import { DIRECTIONS, VEHICLE_TYPES, type Direction, type VehicleType } from '@/lib/api/schemas';

/*
 * Browser-side memory of the console (localStorage):
 * - the vehicles this console reported as arrived, per junction, so it can clear them again
 *   (the API has no "list waiting vehicles" endpoint, ED-089);
 * - the operator id used for commands (audit only; there is no authentication, ED-021).
 */

export interface TrackedVehicle {
  vehicle_id: string;
  vehicle_type: VehicleType;
  direction: Direction;
  arrived_at: string;
}

const TrackedVehiclesSchema = z.array(
  z.object({
    vehicle_id: z.string(),
    vehicle_type: z.enum(VEHICLE_TYPES),
    direction: z.enum(DIRECTIONS),
    arrived_at: z.string(),
  }),
);

export const OPERATOR_ID_PATTERN = /^[A-Za-z0-9._:@-]{1,64}$/;
export const DEFAULT_OPERATOR_ID = 'operator-1';

const vehiclesKey = (junctionId: string) => `fti.vehicles.${junctionId}`;
const OPERATOR_KEY = 'fti.operator-id';
const EMPTY: TrackedVehicle[] = [];

const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; value: TrackedVehicle[] }>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener); // other tabs
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readVehicles(junctionId: string): TrackedVehicle[] {
  const raw = window.localStorage.getItem(vehiclesKey(junctionId));
  const cached = cache.get(junctionId);
  if (cached && cached.raw === raw) return cached.value; // stable reference for React
  let value = EMPTY;
  if (raw) {
    try {
      const parsed = TrackedVehiclesSchema.safeParse(JSON.parse(raw));
      value = parsed.success ? parsed.data : EMPTY;
    } catch {
      value = EMPTY;
    }
  }
  cache.set(junctionId, { raw, value });
  return value;
}

function writeVehicles(junctionId: string, vehicles: TrackedVehicle[]) {
  window.localStorage.setItem(vehiclesKey(junctionId), JSON.stringify(vehicles));
  notify();
}

export function useTrackedVehicles(junctionId: string): TrackedVehicle[] {
  return useSyncExternalStore(
    subscribe,
    () => readVehicles(junctionId),
    () => EMPTY,
  );
}

export function trackVehicle(junctionId: string, vehicle: TrackedVehicle) {
  const others = readVehicles(junctionId).filter((v) => v.vehicle_id !== vehicle.vehicle_id);
  writeVehicles(junctionId, [...others, vehicle]);
}

export function untrackVehicle(junctionId: string, vehicleId: string) {
  writeVehicles(
    junctionId,
    readVehicles(junctionId).filter((vehicle) => vehicle.vehicle_id !== vehicleId),
  );
}

function readOperatorId(): string {
  return window.localStorage.getItem(OPERATOR_KEY) ?? DEFAULT_OPERATOR_ID;
}

export function useOperatorId(): string {
  return useSyncExternalStore(subscribe, readOperatorId, () => DEFAULT_OPERATOR_ID);
}

export function setOperatorId(operatorId: string) {
  window.localStorage.setItem(OPERATOR_KEY, operatorId);
  notify();
}
