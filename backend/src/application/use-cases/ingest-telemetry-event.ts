import { isTimestampTooFarInFuture } from '../../domain/telemetry/telemetry.js';
import { applyTelemetry } from '../../domain/telemetry/vehicle-presence.js';
import { DomainValidationError, EventIdConflictError, JunctionNotFoundError } from '../errors.js';
import type { Clock } from '../ports/clock.js';
import type { JunctionExecutor } from '../ports/junction-executor.js';
import type { StoredTelemetryEvent, TelemetryRepository } from '../ports/telemetry-repository.js';
import { telemetryPayloadHash, type HashableTelemetry } from '../telemetry/payload-hash.js';

export interface IngestTelemetryCommand extends HashableTelemetry {
  readonly requestId?: string | undefined;
}

/** Outcomes that add or remove an ACTIVE vehicle, i.e. change a queue. */
const QUEUE_CHANGING = new Set(['ARRIVAL_RECORDED', 'CLEARANCE_RECORDED']);

export interface IngestTelemetryResult {
  readonly event: StoredTelemetryEvent;
  /** True when this event_id was already processed; `event` is the stored original. */
  readonly duplicate: boolean;
}

/**
 * Ingests one vehicle telemetry event (TEL-001..013):
 * 1. rejects device timestamps more than 60 s in the future (ED-011);
 * 2. runs inside the junction's serial executor (ED-017), so events for one junction never
 *    interleave;
 * 3. stores event, vehicle presence and audit entry in one transaction (TEL-013);
 * 4. answers a repeated event_id with the stored outcome, or 409 if the payload differs (ED-009).
 */
export class IngestTelemetryEvent {
  constructor(
    private readonly telemetry: TelemetryRepository,
    private readonly executor: JunctionExecutor,
    private readonly clock: Clock,
    /** Notified after commit when a queue changed, so the scheduler re-evaluates (ED-062). */
    private readonly onQueueChanged: (junctionId: string, at: Date) => void = () => undefined,
  ) {}

  async execute(command: IngestTelemetryCommand): Promise<IngestTelemetryResult> {
    // Wait time is measured from server receipt, never from the device clock (ED-011).
    const receivedAt = this.clock.now();
    if (isTimestampTooFarInFuture(command.timestamp.getTime(), receivedAt.getTime())) {
      throw new DomainValidationError('Telemetry timestamp is too far in the future', [
        { path: 'timestamp', message: 'must not be more than 60 s ahead of the server clock' },
      ]);
    }

    const payloadHash = telemetryPayloadHash(command);
    const result = await this.executor.run(command.junctionId, () =>
      this.telemetry.ingest(
        {
          eventId: command.eventId,
          junctionId: command.junctionId,
          vehicleId: command.vehicleId,
          eventType: command.eventType,
          vehicleType: command.vehicleType,
          direction: command.direction,
          sequenceNo: command.sequenceNo,
          deviceTimestamp: command.timestamp,
          receivedAt,
          payloadHash,
          requestId: command.requestId,
        },
        (current) => applyTelemetry(current, command, receivedAt.getTime()),
      ),
    );

    switch (result.kind) {
      case 'JUNCTION_NOT_FOUND':
        throw new JunctionNotFoundError(command.junctionId);
      case 'EXISTING':
        if (result.event.payloadHash !== payloadHash) {
          throw new EventIdConflictError(command.eventId);
        }
        return { event: result.event, duplicate: true };
      case 'PROCESSED':
        if (QUEUE_CHANGING.has(result.event.outcome)) {
          this.onQueueChanged(command.junctionId, receivedAt);
        }
        return { event: result.event, duplicate: false };
    }
  }
}
