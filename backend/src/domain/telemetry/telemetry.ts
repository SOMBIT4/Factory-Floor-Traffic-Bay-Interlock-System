/**
 * Telemetry vocabulary (ED-008). Strict four-type vehicle enum: AGV and anything else is
 * rejected (open question recorded in README section 4).
 */

export const TELEMETRY_EVENT_TYPES = ['VEHICLE_ARRIVED', 'VEHICLE_CLEARED'] as const;
export type TelemetryEventType = (typeof TELEMETRY_EVENT_TYPES)[number];

/** Highest priority first (TEL-004). */
export const VEHICLE_TYPES = ['EMERGENCY', 'TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_STATUSES = ['ACTIVE', 'CLEARED'] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

/** Identifiers supplied by devices: short and log-safe. */
export const TELEMETRY_EVENT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
export const VEHICLE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/** Device clocks may run ahead; anything further in the future than this is rejected (ED-011). */
export const MAX_FUTURE_SKEW_MS = 60_000;

/**
 * Rank used to order vehicle types: EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE.
 * Scheduling points (ED-012) build on this in the scheduling phase.
 */
export function priorityRank(type: VehicleType): number {
  return VEHICLE_TYPES.length - VEHICLE_TYPES.indexOf(type);
}

/** Orders vehicle types from highest to lowest priority (negative if `a` ranks higher). */
export function compareVehiclePriority(a: VehicleType, b: VehicleType): number {
  return priorityRank(b) - priorityRank(a);
}

export function isTimestampTooFarInFuture(deviceTimestamp: number, receivedAt: number): boolean {
  return deviceTimestamp - receivedAt > MAX_FUTURE_SKEW_MS;
}
