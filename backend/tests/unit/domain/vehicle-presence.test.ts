import { describe, expect, it } from 'vitest';

import {
  compareVehiclePriority,
  isTimestampTooFarInFuture,
  VEHICLE_TYPES,
} from '../../../src/domain/telemetry/telemetry.js';
import {
  applyTelemetry,
  type TelemetryFacts,
  type VehiclePresence,
} from '../../../src/domain/telemetry/vehicle-presence.js';

const NOW = 1_800_000_000_000;

function event(overrides: Partial<TelemetryFacts> = {}): TelemetryFacts {
  return {
    eventId: 'e-1',
    eventType: 'VEHICLE_ARRIVED',
    vehicleId: 'FL-1',
    vehicleType: 'FORKLIFT',
    direction: 'NORTH',
    sequenceNo: 1,
    ...overrides,
  };
}

const active: VehiclePresence = {
  vehicleId: 'FL-1',
  vehicleType: 'FORKLIFT',
  direction: 'NORTH',
  status: 'ACTIVE',
  lastSequenceNo: 5,
  arrivedAt: NOW - 30_000,
  clearedAt: null,
  lastEventId: 'e-5',
};

const cleared: VehiclePresence = { ...active, status: 'CLEARED', clearedAt: NOW - 1_000 };

describe('vehicle presence rules (ED-010)', () => {
  it('records a first arrival with the server receive time as wait-time basis', () => {
    expect(applyTelemetry(null, event(), NOW)).toEqual({
      outcome: 'ARRIVAL_RECORDED',
      next: {
        vehicleId: 'FL-1',
        vehicleType: 'FORKLIFT',
        direction: 'NORTH',
        status: 'ACTIVE',
        lastSequenceNo: 1,
        arrivedAt: NOW,
        clearedAt: null,
        lastEventId: 'e-1',
      },
      details: { vehicle_type: 'FORKLIFT' },
    });
  });

  it('starts a new visit when a cleared vehicle arrives again', () => {
    const decision = applyTelemetry(cleared, event({ sequenceNo: 6, direction: 'EAST' }), NOW);

    expect(decision.outcome).toBe('ARRIVAL_RECORDED');
    expect(decision.next).toMatchObject({ status: 'ACTIVE', direction: 'EAST', arrivedAt: NOW });
  });

  it.each([5, 4, 0])('ignores sequence_no %i when 5 was already seen (stale)', (sequenceNo) => {
    const decision = applyTelemetry(
      active,
      event({ sequenceNo, eventType: 'VEHICLE_CLEARED' }),
      NOW,
    );

    expect(decision).toEqual({
      outcome: 'IGNORED_STALE',
      next: null,
      details: { sequence_no: sequenceNo, last_sequence_no: 5 },
    });
  });

  it('treats a repeated arrival in the same direction and type as ALREADY_ACTIVE, keeping the wait', () => {
    const decision = applyTelemetry(active, event({ sequenceNo: 6, eventId: 'e-6' }), NOW);

    expect(decision.outcome).toBe('ALREADY_ACTIVE');
    expect(decision.next).toEqual({ ...active, lastSequenceNo: 6, lastEventId: 'e-6' });
  });

  it.each([
    ['direction', { direction: 'EAST' as const }],
    ['vehicle type', { vehicleType: 'TRUCK' as const }],
  ])('rejects an arrival with a different %s while active', (_label, change) => {
    const decision = applyTelemetry(active, event({ sequenceNo: 6, ...change }), NOW);

    expect(decision.outcome).toBe('VEHICLE_STATE_CONFLICT');
    expect(decision.next).toBeNull();
  });

  it('clears an active vehicle and reports how long it waited', () => {
    const decision = applyTelemetry(
      active,
      event({ sequenceNo: 6, eventType: 'VEHICLE_CLEARED', eventId: 'e-6' }),
      NOW,
    );

    expect(decision).toEqual({
      outcome: 'CLEARANCE_RECORDED',
      next: { ...active, status: 'CLEARED', clearedAt: NOW, lastSequenceNo: 6, lastEventId: 'e-6' },
      details: { waited_ms: 30_000 },
    });
  });

  it('still clears when the clearance reports another direction, keeping the visit direction', () => {
    const decision = applyTelemetry(
      active,
      event({ sequenceNo: 6, eventType: 'VEHICLE_CLEARED', direction: 'WEST' }),
      NOW,
    );

    expect(decision.outcome).toBe('CLEARANCE_RECORDED');
    expect(decision.next).toMatchObject({ status: 'CLEARED', direction: 'NORTH' });
    expect(decision.details).toMatchObject({
      direction_mismatch: { active: 'NORTH', reported: 'WEST' },
    });
  });

  it('treats a repeated clearance as ALREADY_CLEARED', () => {
    const decision = applyTelemetry(
      cleared,
      event({ sequenceNo: 6, eventType: 'VEHICLE_CLEARED' }),
      NOW,
    );

    expect(decision.outcome).toBe('ALREADY_CLEARED');
    expect(decision.next).toMatchObject({ status: 'CLEARED', lastSequenceNo: 6 });
  });

  it('stores a tombstone for a clearance without arrival, making a late arrival stale', () => {
    const clear = applyTelemetry(null, event({ sequenceNo: 2, eventType: 'VEHICLE_CLEARED' }), NOW);
    expect(clear.outcome).toBe('CLEARED_WITHOUT_ARRIVAL');
    expect(clear.next).toMatchObject({ status: 'CLEARED', arrivedAt: null, lastSequenceNo: 2 });

    const lateArrival = applyTelemetry(clear.next, event({ sequenceNo: 1 }), NOW + 100);
    expect(lateArrival.outcome).toBe('IGNORED_STALE');
  });
});

describe('priority (TEL-004)', () => {
  it('orders EMERGENCY > TRUCK > FORKLIFT > EMPLOYEE_VEHICLE', () => {
    expect([...VEHICLE_TYPES].reverse().sort(compareVehiclePriority)).toEqual([
      'EMERGENCY',
      'TRUCK',
      'FORKLIFT',
      'EMPLOYEE_VEHICLE',
    ]);
  });
});

describe('device timestamp skew (ED-011)', () => {
  it('accepts up to 60 s ahead and rejects anything further', () => {
    expect(isTimestampTooFarInFuture(NOW + 60_000, NOW)).toBe(false);
    expect(isTimestampTooFarInFuture(NOW + 60_001, NOW)).toBe(true);
    expect(isTimestampTooFarInFuture(NOW - 3_600_000, NOW)).toBe(false);
  });
});
