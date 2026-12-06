import { describe, expect, it } from 'vitest';

import {
  DomainValidationError,
  EventIdConflictError,
  JunctionNotFoundError,
} from '../../../src/application/errors.js';
import type {
  IngestResult,
  StoredTelemetryEvent,
  TelemetryEventInput,
  TelemetryRepository,
} from '../../../src/application/ports/telemetry-repository.js';
import { telemetryPayloadHash } from '../../../src/application/telemetry/payload-hash.js';
import {
  IngestTelemetryEvent,
  type IngestTelemetryCommand,
} from '../../../src/application/use-cases/ingest-telemetry-event.js';
import type {
  PresenceDecision,
  VehiclePresence,
} from '../../../src/domain/telemetry/vehicle-presence.js';
import { InProcessJunctionExecutor } from '../../../src/infrastructure/executor/in-process-junction-executor.js';

const NOW = new Date('2026-12-06T20:00:00.000Z');
const clock = { now: () => NOW };

function command(overrides: Partial<IngestTelemetryCommand> = {}): IngestTelemetryCommand {
  return {
    eventId: 'evt-1',
    junctionId: 'J1',
    vehicleId: 'V1',
    eventType: 'VEHICLE_ARRIVED',
    vehicleType: 'TRUCK',
    direction: 'EAST',
    sequenceNo: 1,
    timestamp: new Date(NOW.getTime() - 500),
    ...overrides,
  };
}

/** In-memory repository with the same contract as the Prisma one. */
class FakeTelemetryRepository implements TelemetryRepository {
  readonly events = new Map<string, StoredTelemetryEvent>();
  readonly vehicles = new Map<string, VehiclePresence>();
  junctions = new Set(['J1']);

  ingest(
    input: TelemetryEventInput,
    decide: (current: VehiclePresence | null) => PresenceDecision,
  ): Promise<IngestResult> {
    if (!this.junctions.has(input.junctionId))
      return Promise.resolve({ kind: 'JUNCTION_NOT_FOUND' });
    const existing = this.events.get(input.eventId);
    if (existing) return Promise.resolve({ kind: 'EXISTING', event: existing });
    const decision = decide(this.vehicles.get(input.vehicleId) ?? null);
    if (decision.next) this.vehicles.set(input.vehicleId, decision.next);
    const event = { ...input, outcome: decision.outcome, outcomeDetails: decision.details };
    this.events.set(input.eventId, event);
    return Promise.resolve({ kind: 'PROCESSED', event });
  }

  findEvent(eventId: string): Promise<StoredTelemetryEvent | null> {
    return Promise.resolve(this.events.get(eventId) ?? null);
  }
}

function setup() {
  const repository = new FakeTelemetryRepository();
  const useCase = new IngestTelemetryEvent(repository, new InProcessJunctionExecutor(), clock);
  return { repository, useCase };
}

describe('IngestTelemetryEvent', () => {
  it('processes a new event using the server clock as receive time', async () => {
    const { useCase, repository } = setup();

    const result = await useCase.execute(command());

    expect(result).toMatchObject({ duplicate: false, event: { outcome: 'ARRIVAL_RECORDED' } });
    expect(result.event.receivedAt).toEqual(NOW);
    expect(repository.vehicles.get('V1')?.arrivedAt).toBe(NOW.getTime());
  });

  it('replays the stored outcome for an identical resend, even with a re-spelled timestamp', async () => {
    const { useCase } = setup();
    const first = await useCase.execute(command());

    const again = await useCase.execute(
      command({ timestamp: new Date(first.event.deviceTimestamp.getTime()) }),
    );

    expect(again).toEqual({ duplicate: true, event: first.event });
  });

  it('rejects a reused event_id with a different payload (EVENT_ID_CONFLICT)', async () => {
    const { useCase } = setup();
    await useCase.execute(command());

    await expect(useCase.execute(command({ sequenceNo: 2 }))).rejects.toBeInstanceOf(
      EventIdConflictError,
    );
  });

  it('rejects device timestamps more than 60 s ahead of the server clock', async () => {
    const { useCase, repository } = setup();

    await expect(
      useCase.execute(command({ timestamp: new Date(NOW.getTime() + 60_001) })),
    ).rejects.toBeInstanceOf(DomainValidationError);
    expect(repository.events.size).toBe(0);
  });

  it('reports an unknown junction', async () => {
    const { useCase } = setup();

    await expect(useCase.execute(command({ junctionId: 'NOPE' }))).rejects.toBeInstanceOf(
      JunctionNotFoundError,
    );
  });
});

describe('telemetryPayloadHash (ED-009)', () => {
  it('is the same for equivalent timestamps and different for any changed field', () => {
    const base = command();
    const hash = telemetryPayloadHash(base);

    expect(
      telemetryPayloadHash({ ...base, timestamp: new Date(base.timestamp.toISOString()) }),
    ).toBe(hash);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    for (const change of [
      { vehicleId: 'V2' },
      { direction: 'WEST' as const },
      { sequenceNo: 2 },
      { junctionId: 'J2' },
      { timestamp: new Date(base.timestamp.getTime() + 1) },
    ]) {
      expect(telemetryPayloadHash({ ...base, ...change })).not.toBe(hash);
    }
  });
});
