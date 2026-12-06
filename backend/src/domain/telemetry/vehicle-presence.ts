import type { Instant } from '../control/junction-control-state.js';
import type { Direction } from '../junction/junction.js';
import type { TelemetryEventType, VehicleStatus, VehicleType } from './telemetry.js';

/**
 * Presence of one vehicle at one junction. One row per (junction, vehicle) is kept forever:
 * it remembers the highest sequence number seen, so late or replayed events are recognised
 * as stale (ED-010). Queues are the COUNT of ACTIVE rows per direction (ED-011).
 */
export interface VehiclePresence {
  readonly vehicleId: string;
  readonly vehicleType: VehicleType;
  readonly direction: Direction;
  readonly status: VehicleStatus;
  readonly lastSequenceNo: number;
  /** Server receive time of the arrival that started the current visit (wait-time basis). */
  readonly arrivedAt: Instant | null;
  readonly clearedAt: Instant | null;
  readonly lastEventId: string;
}

export interface TelemetryFacts {
  readonly eventId: string;
  readonly eventType: TelemetryEventType;
  readonly vehicleId: string;
  readonly vehicleType: VehicleType;
  readonly direction: Direction;
  readonly sequenceNo: number;
}

export const PRESENCE_OUTCOMES = [
  'ARRIVAL_RECORDED',
  'CLEARANCE_RECORDED',
  'CLEARED_WITHOUT_ARRIVAL',
  'ALREADY_ACTIVE',
  'ALREADY_CLEARED',
  'IGNORED_STALE',
  'VEHICLE_STATE_CONFLICT',
] as const;
export type PresenceOutcome = (typeof PRESENCE_OUTCOMES)[number];

export interface PresenceDecision {
  readonly outcome: PresenceOutcome;
  /** The presence to store, or null when the stored presence must stay exactly as it is. */
  readonly next: VehiclePresence | null;
  /** Why the decision was taken (audit details, AUD-006). */
  readonly details: Readonly<Record<string, unknown>>;
}

/**
 * Applies one telemetry event to the current presence of its vehicle (pure; ED-010).
 *
 * - sequence_no <= last seen                -> IGNORED_STALE (nothing changes)
 * - ARRIVED, not present / cleared          -> ARRIVAL_RECORDED (new visit)
 * - ARRIVED, active, same direction + type  -> ALREADY_ACTIVE (sequence advances, wait kept)
 * - ARRIVED, active, different dir or type  -> VEHICLE_STATE_CONFLICT (rejected, nothing changes)
 * - CLEARED, active                         -> CLEARANCE_RECORDED (mismatches noted, still cleared)
 * - CLEARED, already cleared                -> ALREADY_CLEARED (sequence advances)
 * - CLEARED, never seen                     -> CLEARED_WITHOUT_ARRIVAL (tombstone, so a late
 *                                              arrival with a lower sequence becomes stale)
 */
export function applyTelemetry(
  current: VehiclePresence | null,
  event: TelemetryFacts,
  receivedAt: Instant,
): PresenceDecision {
  if (current && event.sequenceNo <= current.lastSequenceNo) {
    return {
      outcome: 'IGNORED_STALE',
      next: null,
      details: { sequence_no: event.sequenceNo, last_sequence_no: current.lastSequenceNo },
    };
  }

  const advanced = (presence: VehiclePresence): VehiclePresence => ({
    ...presence,
    lastSequenceNo: event.sequenceNo,
    lastEventId: event.eventId,
  });

  if (event.eventType === 'VEHICLE_ARRIVED') {
    if (!current || current.status === 'CLEARED') {
      return {
        outcome: 'ARRIVAL_RECORDED',
        next: {
          vehicleId: event.vehicleId,
          vehicleType: event.vehicleType,
          direction: event.direction,
          status: 'ACTIVE',
          lastSequenceNo: event.sequenceNo,
          arrivedAt: receivedAt,
          clearedAt: null,
          lastEventId: event.eventId,
        },
        details: { vehicle_type: event.vehicleType },
      };
    }
    if (current.direction === event.direction && current.vehicleType === event.vehicleType) {
      return {
        outcome: 'ALREADY_ACTIVE',
        next: advanced(current),
        details: { sequence_no: event.sequenceNo, active_since: current.arrivedAt },
      };
    }
    return {
      outcome: 'VEHICLE_STATE_CONFLICT',
      next: null,
      details: {
        active_direction: current.direction,
        active_vehicle_type: current.vehicleType,
        reported_direction: event.direction,
        reported_vehicle_type: event.vehicleType,
      },
    };
  }

  // VEHICLE_CLEARED
  if (!current) {
    return {
      outcome: 'CLEARED_WITHOUT_ARRIVAL',
      next: {
        vehicleId: event.vehicleId,
        vehicleType: event.vehicleType,
        direction: event.direction,
        status: 'CLEARED',
        lastSequenceNo: event.sequenceNo,
        arrivedAt: null,
        clearedAt: receivedAt,
        lastEventId: event.eventId,
      },
      details: { sequence_no: event.sequenceNo },
    };
  }
  if (current.status === 'CLEARED') {
    return {
      outcome: 'ALREADY_CLEARED',
      next: advanced(current),
      details: { sequence_no: event.sequenceNo },
    };
  }
  const mismatches = {
    ...(current.direction === event.direction
      ? {}
      : { direction_mismatch: { active: current.direction, reported: event.direction } }),
    ...(current.vehicleType === event.vehicleType
      ? {}
      : { vehicle_type_mismatch: { active: current.vehicleType, reported: event.vehicleType } }),
  };
  return {
    outcome: 'CLEARANCE_RECORDED',
    // The visit's own direction and type are kept, so it leaves the queue it was counted in.
    next: { ...advanced(current), status: 'CLEARED', clearedAt: receivedAt },
    details: {
      waited_ms: current.arrivedAt === null ? null : receivedAt - current.arrivedAt,
      ...mismatches,
    },
  };
}
