import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  applyTelemetry,
  type TelemetryFacts,
  type VehiclePresence,
} from '../../src/domain/telemetry/vehicle-presence.js';

/**
 * TEL-007 / TEL-008 / TEL-012: whatever order, duplication or interleaving events arrive in,
 * a vehicle ends in the state its highest-sequence event implies, and queues (COUNT of
 * ACTIVE vehicles) can never be negative. Failures print a seed; FC_SEED / FC_NUM_RUNS apply.
 */
const NUM_RUNS = Number(process.env.FC_NUM_RUNS ?? 300);
const SEED = process.env.FC_SEED === undefined ? undefined : Number(process.env.FC_SEED);
const params = { numRuns: NUM_RUNS, ...(SEED === undefined ? {} : { seed: SEED }) };

/** A vehicle's true history: alternating arrive/clear with strictly increasing sequence numbers. */
const vehicleHistory = fc
  .record({
    vehicleId: fc.constantFrom('V1', 'V2', 'V3', 'V4'),
    startsWithArrival: fc.boolean(),
    length: fc.integer({ min: 1, max: 8 }),
  })
  .map(({ vehicleId, startsWithArrival, length }) =>
    Array.from({ length }, (_, i): TelemetryFacts => ({
      eventId: `${vehicleId}-${String(i + 1)}`,
      eventType: (i % 2 === 0) === startsWithArrival ? 'VEHICLE_ARRIVED' : 'VEHICLE_CLEARED',
      vehicleId,
      vehicleType: 'TRUCK',
      direction: 'SOUTH',
      sequenceNo: i + 1,
    })),
  );

/** Delivery as seen by the server: shuffled, with some events delivered several times. */
const delivery = fc
  .uniqueArray(vehicleHistory, { selector: (history) => history[0]?.vehicleId, maxLength: 4 })
  .chain((histories) => {
    const events = histories.flat();
    return fc
      .array(fc.integer({ min: 0, max: Math.max(0, events.length - 1) }), { maxLength: 10 })
      .chain((repeats) => {
        const all = [...events, ...repeats.flatMap((i) => (events[i] ? [events[i]] : []))];
        // Full-length shuffle: every event (and every repeat) is delivered, order is random.
        return fc.shuffledSubarray(all, { minLength: all.length });
      })
      .map((delivered) => ({ histories, delivered }));
  });

function replay(events: readonly TelemetryFacts[]) {
  const presence = new Map<string, VehiclePresence>();
  let now = 1_800_000_000_000;
  let minimumQueue = 0;
  for (const event of events) {
    now += 10;
    const decision = applyTelemetry(presence.get(event.vehicleId) ?? null, event, now);
    if (decision.next) presence.set(event.vehicleId, decision.next);
    const queue = [...presence.values()].filter((vehicle) => vehicle.status === 'ACTIVE').length;
    minimumQueue = Math.min(minimumQueue, queue);
  }
  return { presence, minimumQueue };
}

describe('vehicle presence under any delivery order (property-based)', () => {
  it('ends in the state implied by each vehicle’s highest-sequence event', () => {
    fc.assert(
      fc.property(delivery, ({ histories, delivered }) => {
        const { presence } = replay(delivered);
        for (const history of histories) {
          const last = history.at(-1);
          if (!last) continue;
          const final = presence.get(last.vehicleId);
          expect(final?.lastSequenceNo).toBe(last.sequenceNo);
          expect(final?.status).toBe(last.eventType === 'VEHICLE_ARRIVED' ? 'ACTIVE' : 'CLEARED');
        }
      }),
      params,
    );
  });

  it('never produces a negative queue', () => {
    fc.assert(
      fc.property(delivery, ({ delivered }) => {
        expect(replay(delivered).minimumQueue).toBeGreaterThanOrEqual(0);
      }),
      params,
    );
  });

  it('is idempotent: delivering every event twice gives the same final state', () => {
    fc.assert(
      fc.property(delivery, ({ delivered }) => {
        const once = replay(delivered).presence;
        const twice = replay(delivered.flatMap((event) => [event, event])).presence;
        expect(
          new Map([...twice].map(([id, p]) => [id, { ...p, arrivedAt: 0, clearedAt: 0 }])),
        ).toEqual(new Map([...once].map(([id, p]) => [id, { ...p, arrivedAt: 0, clearedAt: 0 }])));
      }),
      params,
    );
  });
});
