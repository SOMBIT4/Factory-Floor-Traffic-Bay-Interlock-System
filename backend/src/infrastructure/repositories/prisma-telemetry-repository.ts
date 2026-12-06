import type {
  IngestResult,
  StoredTelemetryEvent,
  TelemetryEventInput,
  TelemetryRepository,
} from '../../application/ports/telemetry-repository.js';
import type {
  PresenceDecision,
  PresenceOutcome,
  VehiclePresence,
} from '../../domain/telemetry/vehicle-presence.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { isUniqueViolation, translateDatabaseError } from '../database/database-errors.js';
import { fromJsonObject, toJsonObject } from '../database/json.js';
import type { PrismaClient } from '../database/prisma-client.js';

/** Audit event type for each telemetry outcome (every processed event is audited once). */
const AUDIT_EVENT_TYPE: Readonly<Record<PresenceOutcome, string>> = {
  ARRIVAL_RECORDED: 'VEHICLE_ARRIVED',
  CLEARANCE_RECORDED: 'VEHICLE_CLEARED',
  CLEARED_WITHOUT_ARRIVAL: 'VEHICLE_CLEARED_WITHOUT_ARRIVAL',
  ALREADY_ACTIVE: 'TELEMETRY_ALREADY_ACTIVE',
  ALREADY_CLEARED: 'TELEMETRY_ALREADY_CLEARED',
  IGNORED_STALE: 'TELEMETRY_IGNORED_STALE',
  VEHICLE_STATE_CONFLICT: 'TELEMETRY_REJECTED_CONFLICT',
};

const TELEMETRY_ACTOR = 'telemetry';

type EventRow = Prisma.TelemetryEventGetPayload<object>;
type VehicleRow = Prisma.VehicleGetPayload<object>;

export class PrismaTelemetryRepository implements TelemetryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async ingest(
    input: TelemetryEventInput,
    decide: (current: VehiclePresence | null) => PresenceDecision,
  ): Promise<IngestResult> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const state = await tx.junctionState.findUnique({
            where: { junctionId: input.junctionId },
            select: { mode: true },
          });
          if (!state) return { kind: 'JUNCTION_NOT_FOUND' } as const;

          const existing = await tx.telemetryEvent.findUnique({
            where: { eventId: input.eventId },
          });
          if (existing) return { kind: 'EXISTING', event: toStored(existing) } as const;

          const key = { junctionId: input.junctionId, vehicleId: input.vehicleId };
          const vehicle = await tx.vehicle.findUnique({ where: { junctionId_vehicleId: key } });
          const decision = decide(vehicle ? toPresence(vehicle) : null);

          if (decision.next) {
            const data = toVehicleData(decision.next);
            if (vehicle) {
              // Optimistic guard (ED-017): only update the row we read. The executor already
              // serialises a junction, so a miss means a second writer bypassed it.
              const updated = await tx.vehicle.updateMany({
                where: { ...key, lastSequenceNo: vehicle.lastSequenceNo },
                data,
              });
              if (updated.count !== 1) {
                throw new Error(`Concurrent modification of vehicle ${input.vehicleId}`);
              }
            } else {
              await tx.vehicle.create({ data: { ...key, ...data } });
            }
          }

          const event = await tx.telemetryEvent.create({
            data: {
              eventId: input.eventId,
              junctionId: input.junctionId,
              vehicleId: input.vehicleId,
              eventType: input.eventType,
              vehicleType: input.vehicleType,
              direction: input.direction,
              sequenceNo: BigInt(input.sequenceNo),
              deviceTimestamp: input.deviceTimestamp,
              receivedAt: input.receivedAt,
              payloadHash: input.payloadHash,
              outcome: decision.outcome,
              outcomeDetails: toJsonObject(decision.details),
            },
          });

          await tx.auditLog.create({
            data: {
              junctionId: input.junctionId,
              eventType: AUDIT_EVENT_TYPE[decision.outcome],
              actor: TELEMETRY_ACTOR,
              direction: input.direction,
              mode: state.mode,
              requestId: input.requestId ?? null,
              details: toJsonObject({
                event_id: input.eventId,
                vehicle_id: input.vehicleId,
                vehicle_type: input.vehicleType,
                telemetry_event_type: input.eventType,
                sequence_no: input.sequenceNo,
                outcome: decision.outcome,
                ...decision.details,
              }),
            },
          });

          return { kind: 'PROCESSED', event: toStored(event) } as const;
        },
        // Generous limits: under load a transaction may wait for a pooled connection.
        { maxWait: 10_000, timeout: 15_000 },
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Another writer stored this event_id first (e.g. the same id sent to two junctions
        // at once). Its stored outcome decides: duplicate or conflict.
        const winner = await this.findEvent(input.eventId);
        if (winner) return { kind: 'EXISTING', event: winner };
      }
      throw translateDatabaseError(error);
    }
  }

  async findEvent(eventId: string): Promise<StoredTelemetryEvent | null> {
    try {
      const row = await this.prisma.telemetryEvent.findUnique({ where: { eventId } });
      return row ? toStored(row) : null;
    } catch (error) {
      throw translateDatabaseError(error);
    }
  }
}

function toStored(row: EventRow): StoredTelemetryEvent {
  return {
    eventId: row.eventId,
    junctionId: row.junctionId,
    vehicleId: row.vehicleId,
    eventType: row.eventType,
    vehicleType: row.vehicleType,
    direction: row.direction,
    sequenceNo: Number(row.sequenceNo),
    deviceTimestamp: row.deviceTimestamp,
    receivedAt: row.receivedAt,
    payloadHash: row.payloadHash,
    outcome: row.outcome,
    outcomeDetails: fromJsonObject(row.outcomeDetails),
  };
}

function toPresence(row: VehicleRow): VehiclePresence {
  return {
    vehicleId: row.vehicleId,
    vehicleType: row.vehicleType,
    direction: row.direction,
    status: row.status,
    lastSequenceNo: Number(row.lastSequenceNo),
    arrivedAt: row.arrivedAt?.getTime() ?? null,
    clearedAt: row.clearedAt?.getTime() ?? null,
    lastEventId: row.lastEventId,
  };
}

function toVehicleData(presence: VehiclePresence) {
  return {
    vehicleType: presence.vehicleType,
    direction: presence.direction,
    status: presence.status,
    lastSequenceNo: BigInt(presence.lastSequenceNo),
    arrivedAt: presence.arrivedAt === null ? null : new Date(presence.arrivedAt),
    clearedAt: presence.clearedAt === null ? null : new Date(presence.clearedAt),
    lastEventId: presence.lastEventId,
  };
}
