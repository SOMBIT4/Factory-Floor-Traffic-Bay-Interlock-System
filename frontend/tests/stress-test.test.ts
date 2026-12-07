import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api/client';
import {
  aspectSequence,
  buildStressPlan,
  evaluateStress,
  fireConcurrently,
  hasConflict,
  type StressRequest,
  type StressResult,
} from '@/lib/stress-test';

import { makeSnapshot, withActual } from './fixtures';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('fireConcurrently', () => {
  it('starts every request before any of them has answered', async () => {
    const started: string[] = [];
    const pending = Array.from({ length: 5 }, () =>
      deferred<{ outcome: string; duplicate: boolean }>(),
    );
    const keys = ['truck', 'emergency', 'manual', 'truck-duplicate', 'forklift'] as const;
    const requests: StressRequest[] = keys.map((key, index) => ({
      key,
      label: key,
      send: () => {
        started.push(key);
        return (pending[index] as (typeof pending)[number]).promise;
      },
    }));

    const run = fireConcurrently(requests);
    // Nothing has resolved yet, and all five are already in flight.
    expect(started).toEqual([...keys]);

    pending[0]?.resolve({ outcome: 'ARRIVAL_RECORDED', duplicate: false });
    pending[1]?.resolve({ outcome: 'ARRIVAL_RECORDED', duplicate: false });
    pending[2]?.reject(
      new ApiError({
        kind: 'http',
        status: 409,
        code: 'EMERGENCY_ACTIVE',
        message: 'An emergency vehicle has priority',
      }),
    );
    pending[3]?.resolve({ outcome: 'ARRIVAL_RECORDED', duplicate: true });
    pending[4]?.reject(new ApiError({ kind: 'unreachable', code: 'UNREACHABLE', message: 'x' }));

    const results = await run;
    expect(results.map((r) => [r.key, r.status, r.outcome, r.duplicate])).toEqual([
      ['truck', 200, 'ARRIVAL_RECORDED', false],
      ['emergency', 200, 'ARRIVAL_RECORDED', false],
      ['manual', 409, 'EMERGENCY_ACTIVE', false],
      ['truck-duplicate', 200, 'ARRIVAL_RECORDED', true],
      ['forklift', null, 'UNREACHABLE', false],
    ]);
  });

  it('plans five requests: the duplicate reuses the truck event, vehicles are distinct', () => {
    const plan = buildStressPlan('JUNCTION_T', '2026-01-01T12:00:00.000Z', 'operator-1');
    expect(plan.requests.map((r) => r.key)).toEqual([
      'truck',
      'emergency',
      'manual',
      'truck-duplicate',
      'forklift',
    ]);
    expect(plan.vehicles.map((v) => [v.vehicle_type, v.direction])).toEqual([
      ['TRUCK', 'NORTH'],
      ['EMERGENCY', 'EAST'],
      ['FORKLIFT', 'WEST'],
    ]);
    expect(new Set(plan.vehicles.map((v) => v.vehicle_id)).size).toBe(3);
  });
});

const ok = (key: StressResult['key'], outcome: string, duplicate = false, status = 200) =>
  ({
    key,
    label: key,
    status,
    outcome,
    duplicate,
    startedAtMs: 0,
    durationMs: 10,
  }) satisfies StressResult;

const raceResults = (manual: StressResult): StressResult[] => [
  ok('truck', 'ARRIVAL_RECORDED'),
  ok('emergency', 'ARRIVAL_RECORDED'),
  manual,
  ok('truck-duplicate', 'ARRIVAL_RECORDED', true),
  ok('forklift', 'ARRIVAL_RECORDED'),
];

const queuesWith = (total: number) => ({
  NORTH: { count: total, emergency_count: 0, oldest_arrival_at: null },
  SOUTH: { count: 0, emergency_count: 0, oldest_arrival_at: null },
  EAST: { count: 0, emergency_count: 0, oldest_arrival_at: null },
  WEST: { count: 0, emergency_count: 0, oldest_arrival_at: null },
});

const before = withActual('NS_GREEN', { queues: queuesWith(2) });
const emergencyAfter = (overrides = {}) =>
  withActual('NS_GREEN', {
    mode: 'EMERGENCY',
    queues: queuesWith(5),
    emergency: { active: true, axis: 'EW', count: 1 },
    goal: { aspect: 'EW_GREEN', source: 'EMERGENCY', since: '2026-01-01T12:00:00.000Z' },
    ...overrides,
  });
const safeSamples = ['NS_YELLOW', 'NS_YELLOW', 'ALL_RED', 'EW_GREEN'].map((aspect) =>
  withActual(aspect as 'NS_YELLOW'),
);

describe('evaluateStress', () => {
  it('passes when the emergency was processed first (manual refused)', () => {
    const checks = evaluateStress({
      results: raceResults(ok('manual', 'EMERGENCY_ACTIVE', false, 409)),
      before,
      after: emergencyAfter(),
      samples: safeSamples,
    });
    expect(checks.every((check) => check.passed)).toBe(true);
    expect(checks[2]?.explanation).toContain('emergency was processed first');
    expect(checks[4]?.explanation).toContain('NS_GREEN → NS_YELLOW → ALL_RED → EW_GREEN');
  });

  it('passes when the manual request was processed first and then suspended', () => {
    const checks = evaluateStress({
      results: raceResults(ok('manual', 'APPLIED', false, 202)),
      before,
      after: emergencyAfter({
        manual_override: {
          axis: 'NS',
          expires_at: '2026-01-01T12:01:00.000Z',
          command_id: 'm',
          operator_id: 'operator-1',
          suspended: true,
        },
      }),
      samples: safeSamples,
    });
    expect(checks.every((check) => check.passed)).toBe(true);
    expect(checks[2]?.explanation).toContain('manual request was processed first');
  });

  it('fails when the duplicate was applied twice and the queue counted it', () => {
    const results = raceResults(ok('manual', 'EMERGENCY_ACTIVE', false, 409));
    results[3] = ok('truck-duplicate', 'ARRIVAL_RECORDED', false);
    const checks = evaluateStress({
      results,
      before,
      after: emergencyAfter({ queues: queuesWith(6) }),
      samples: safeSamples,
    });
    expect(checks[0]?.passed).toBe(false);
    expect(checks[1]?.passed).toBe(false);
    expect(checks[1]?.explanation).toContain('2 → 6');
  });

  it('fails on a green-to-green switch or a conflicting state', () => {
    const skipped = evaluateStress({
      results: raceResults(ok('manual', 'EMERGENCY_ACTIVE', false, 409)),
      before,
      after: emergencyAfter(),
      samples: [withActual('EW_GREEN')],
    });
    expect(skipped[4]?.passed).toBe(false);
    expect(skipped[4]?.explanation).toContain('NS_GREEN → EW_GREEN');

    const conflict = makeSnapshot({
      actual: {
        aspect: 'NS_GREEN',
        signals: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'GREEN', WEST: 'RED' },
        since: null,
      },
    });
    expect(hasConflict(conflict)).toBe(true);
    expect(hasConflict(withActual('EW_YELLOW'))).toBe(false);
  });

  it('accepts a junction that was already in fail-safe (manual refused, emergency held)', () => {
    const degraded = makeSnapshot({ mode: 'DEGRADED', queues: queuesWith(2) });
    const checks = evaluateStress({
      results: raceResults(ok('manual', 'JUNCTION_DEGRADED', false, 409)),
      before: degraded,
      after: makeSnapshot({
        mode: 'DEGRADED',
        queues: queuesWith(5),
        emergency: { active: true, axis: 'EW', count: 1 },
      }),
      samples: [],
    });
    expect(checks.every((check) => check.passed)).toBe(true);
    expect(checks[2]?.label).toBe('Fail-safe respected');
  });

  it('collapses repeated samples into the observed sequence', () => {
    expect(
      aspectSequence([withActual('ALL_RED'), withActual('ALL_RED'), withActual('NS_GREEN')]),
    ).toEqual(['ALL_RED', 'NS_GREEN']);
  });
});
