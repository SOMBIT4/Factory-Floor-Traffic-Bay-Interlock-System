import type { Direction } from '../../domain/junction/junction.js';
import type { TelemetryEventType, VehicleType } from '../../domain/telemetry/telemetry.js';
import type {
  PresenceDecision,
  PresenceOutcome,
  VehiclePresence,
} from '../../domain/telemetry/vehicle-presence.js';

export interface TelemetryEventInput {
  readonly eventId: string;
  readonly junctionId: string;
  readonly vehicleId: string;
  readonly eventType: TelemetryEventType;
  readonly vehicleType: VehicleType;
  readonly direction: Direction;
  readonly sequenceNo: number;
  readonly deviceTimestamp: Date;
  readonly receivedAt: Date;
  readonly payloadHash: string;
  /** Correlates the audit entry with the HTTP request; not part of the payload hash. */
  readonly requestId?: string | undefined;
}

export interface StoredTelemetryEvent extends TelemetryEventInput {
  readonly outcome: PresenceOutcome;
  readonly outcomeDetails: Readonly<Record<string, unknown>>;
}

export type IngestResult =
  /** The event was new and has been applied (all rows committed in one transaction). */
  | { readonly kind: 'PROCESSED'; readonly event: StoredTelemetryEvent }
  /** An event with this event_id already exists; nothing was written. */
  | { readonly kind: 'EXISTING'; readonly event: StoredTelemetryEvent }
  | { readonly kind: 'JUNCTION_NOT_FOUND' };

export interface TelemetryRepository {
  /**
   * In ONE transaction (TEL-013): checks the junction and the event_id, loads the vehicle's
   * presence, asks `decide` what to do, then stores the vehicle, the event and its audit
   * entry. If a concurrent writer inserts the same event_id first, returns EXISTING.
   */
  ingest(
    input: TelemetryEventInput,
    decide: (current: VehiclePresence | null) => PresenceDecision,
  ): Promise<IngestResult>;

  findEvent(eventId: string): Promise<StoredTelemetryEvent | null>;
}
