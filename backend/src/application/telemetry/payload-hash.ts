import { createHash } from 'node:crypto';

import type { Direction } from '../../domain/junction/junction.js';
import type { TelemetryEventType, VehicleType } from '../../domain/telemetry/telemetry.js';

export interface HashableTelemetry {
  readonly eventId: string;
  readonly junctionId: string;
  readonly vehicleId: string;
  readonly eventType: TelemetryEventType;
  readonly vehicleType: VehicleType;
  readonly direction: Direction;
  readonly sequenceNo: number;
  readonly timestamp: Date;
}

/**
 * SHA-256 of the canonical payload (ED-009). Fields are hashed in a fixed order and the
 * timestamp as epoch milliseconds, so key order and equivalent ISO spellings
 * (`...Z` vs `...000Z` vs `+00:00`) produce the same hash.
 */
export function telemetryPayloadHash(event: HashableTelemetry): string {
  const canonical = JSON.stringify([
    event.eventId,
    event.junctionId,
    event.vehicleId,
    event.eventType,
    event.vehicleType,
    event.direction,
    event.sequenceNo,
    event.timestamp.getTime(),
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}
