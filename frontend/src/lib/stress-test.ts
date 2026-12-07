import { isApiError } from '@/lib/api/client';
import { sendOperatorCommand, sendTelemetry } from '@/lib/api/endpoints';
import type {
  Direction,
  JunctionSnapshot,
  ObservedAspect,
  TelemetryEventRequest,
  VehicleType,
} from '@/lib/api/schemas';
import { arrivalEvent, newId, newVehicleId } from '@/lib/console-actions';
import type { TrackedVehicle } from '@/lib/console-store';

/*
 * The 1-click "Concurrent Stress Test" (assessment §4.2): five requests fired in the same tick,
 * so the backend receives them as a real race. Which one the per-junction executor processes
 * first varies from run to run; the verdict accepts every SAFE order and explains which one
 * happened, and fails on anything unsafe or inconsistent.
 */

export type StressKey = 'truck' | 'emergency' | 'manual' | 'truck-duplicate' | 'forklift';

export interface StressRequest {
  key: StressKey;
  label: string;
  send: () => Promise<{ outcome: string; duplicate: boolean }>;
}

export interface StressPlan {
  requests: StressRequest[];
  /** Vehicles the plan adds (for clean-up afterwards). */
  vehicles: TrackedVehicle[];
}

export interface StressResult {
  key: StressKey;
  label: string;
  /** HTTP status, or null when the backend could not be reached. */
  status: number | null;
  /** Backend outcome (success) or error code (refusal / failure). */
  outcome: string;
  duplicate: boolean;
  /** When the request was started, relative to the first one (ms). */
  startedAtMs: number;
  durationMs: number;
}

export function buildStressPlan(
  junctionId: string,
  timestamp: string,
  operatorId: string,
): StressPlan {
  const vehicle = (type: VehicleType, direction: Direction): TelemetryEventRequest =>
    arrivalEvent({
      junctionId,
      vehicleId: newVehicleId(type),
      vehicleType: type,
      direction,
      timestamp,
    });
  const truck = vehicle('TRUCK', 'NORTH');
  const emergency = vehicle('EMERGENCY', 'EAST');
  const forklift = vehicle('FORKLIFT', 'WEST');

  const telemetry = (event: TelemetryEventRequest) => async () => {
    const response = await sendTelemetry(event);
    return { outcome: response.outcome, duplicate: response.duplicate };
  };

  return {
    requests: [
      { key: 'truck', label: 'Truck arrives from North', send: telemetry(truck) },
      {
        key: 'emergency',
        label: 'Emergency vehicle arrives from East',
        send: telemetry(emergency),
      },
      {
        key: 'manual',
        label: 'Manual override: hold North–South green',
        send: async () => {
          const response = await sendOperatorCommand(junctionId, {
            command_id: newId(),
            type: 'MANUAL_GREEN_REQUEST',
            direction: 'NORTH',
            duration_seconds: 60,
            operator_id: operatorId,
          });
          return { outcome: response.outcome, duplicate: response.duplicate };
        },
      },
      {
        key: 'truck-duplicate',
        label: 'Same truck event again (duplicate event_id)',
        send: telemetry(truck),
      },
      { key: 'forklift', label: 'Forklift arrives from West', send: telemetry(forklift) },
    ],
    vehicles: [truck, emergency, forklift].map((event) => ({
      vehicle_id: event.vehicle_id,
      vehicle_type: event.vehicle_type,
      direction: event.direction,
      arrived_at: event.timestamp,
    })),
  };
}

/** Starts every request before awaiting any of them: they are in flight together. */
export async function fireConcurrently(
  requests: StressRequest[],
  clock: () => number = () => performance.now(),
): Promise<StressResult[]> {
  const origin = clock();
  const inFlight = requests.map((request) => {
    const startedAt = clock();
    return request.send().then(
      (response) => ({
        key: request.key,
        label: request.label,
        status: request.key === 'manual' ? 202 : 200,
        outcome: response.outcome,
        duplicate: response.duplicate,
        startedAtMs: startedAt - origin,
        durationMs: clock() - startedAt,
      }),
      (error: unknown) => ({
        key: request.key,
        label: request.label,
        status: isApiError(error) ? (error.status ?? null) : null,
        outcome: isApiError(error) ? error.code : 'ERROR',
        duplicate: false,
        startedAtMs: startedAt - origin,
        durationMs: clock() - startedAt,
      }),
    );
  });
  return Promise.all(inFlight);
}

export interface StressCheck {
  label: string;
  passed: boolean;
  explanation: string;
}

const totalQueue = (snapshot: JunctionSnapshot) =>
  Object.values(snapshot.queues).reduce((sum, queue) => sum + queue.count, 0);

const RED_OR_UNKNOWN = new Set(['RED', 'UNKNOWN']);

/** Both axes showing something other than red at the same time = a conflict. */
export function hasConflict(snapshot: JunctionSnapshot): boolean {
  const { NORTH, SOUTH, EAST, WEST } = snapshot.actual.signals;
  const nsActive = !RED_OR_UNKNOWN.has(NORTH) || !RED_OR_UNKNOWN.has(SOUTH);
  const ewActive = !RED_OR_UNKNOWN.has(EAST) || !RED_OR_UNKNOWN.has(WEST);
  return nsActive && ewActive;
}

/** Collapses consecutive samples into the sequence of confirmed aspects that was observed. */
export function aspectSequence(samples: JunctionSnapshot[]): ObservedAspect[] {
  const sequence: ObservedAspect[] = [];
  for (const sample of samples) {
    if (sequence.at(-1) !== sample.actual.aspect) sequence.push(sample.actual.aspect);
  }
  return sequence;
}

/** Allowed next confirmed aspect (the safety graph, seen from outside; UNKNOWN = a fault). */
function allowedStep(from: ObservedAspect, to: ObservedAspect): boolean {
  if (from === 'UNKNOWN' || to === 'UNKNOWN') return true;
  const next: Record<Exclude<ObservedAspect, 'UNKNOWN'>, ObservedAspect[]> = {
    ALL_RED: ['NS_GREEN', 'EW_GREEN'],
    NS_GREEN: ['NS_YELLOW'],
    NS_YELLOW: ['ALL_RED'],
    EW_GREEN: ['EW_YELLOW'],
    EW_YELLOW: ['ALL_RED'],
  };
  return next[from].includes(to);
}

export function evaluateStress(input: {
  results: StressResult[];
  before: JunctionSnapshot;
  /** Snapshot taken right after every response arrived. */
  after: JunctionSnapshot;
  /** Snapshots sampled while watching the junction afterwards. */
  samples: JunctionSnapshot[];
}): StressCheck[] {
  const { results, before, after, samples } = input;
  const byKey = (key: StressKey) => results.find((result) => result.key === key);
  const checks: StressCheck[] = [];

  // 1. Idempotency under a race.
  const pair = [byKey('truck'), byKey('truck-duplicate')];
  const recorded = pair.filter((r) => r?.status === 200 && r.outcome === 'ARRIVAL_RECORDED');
  const applied = recorded.filter((r) => r && !r.duplicate).length;
  checks.push({
    label: 'Duplicate truck event applied exactly once',
    passed: recorded.length === 2 && applied === 1,
    explanation:
      recorded.length === 2 && applied === 1
        ? 'Both copies were answered; one was applied and the other recognised as a duplicate.'
        : `Expected one applied and one duplicate; got ${pair.map((r) => `${r?.outcome ?? 'none'}${r?.duplicate ? ' (duplicate)' : ''}`).join(' and ')}.`,
  });

  // 2. Queue consistency: three distinct vehicles, never four.
  const grew = totalQueue(after) - totalQueue(before);
  checks.push({
    label: 'Queue grew by exactly 3 vehicles',
    passed: grew === 3,
    explanation: `Waiting vehicles ${String(totalQueue(before))} → ${String(totalQueue(after))} (truck, emergency vehicle and forklift; the duplicate is not counted).`,
  });

  // 3. Arbitration: the emergency always wins over the manual request, in either order.
  const manual = byKey('manual');
  let arbitration: StressCheck;
  if (before.mode === 'DEGRADED') {
    arbitration = {
      label: 'Fail-safe respected',
      passed: manual?.status === 409 && after.mode === 'DEGRADED',
      explanation:
        'The junction was already in fail-safe: the manual request is refused and the emergency is recorded but held until an operator resets the fault.',
    };
  } else if (manual?.status === 409 && manual.outcome === 'EMERGENCY_ACTIVE') {
    arbitration = {
      label: 'Emergency has priority over the manual override',
      passed: after.mode === 'EMERGENCY',
      explanation:
        'The emergency was processed first, so the manual request was refused (409 EMERGENCY_ACTIVE).',
    };
  } else if (manual?.status === 202 && after.manual_override?.suspended === true) {
    arbitration = {
      label: 'Emergency has priority over the manual override',
      passed: after.mode === 'EMERGENCY',
      explanation:
        'The manual request was processed first; the emergency then suspended it (it resumes afterwards if it has not expired).',
    };
  } else if (manual?.status === 409 && manual.outcome === 'MANUAL_TRANSITION_IN_PROGRESS') {
    arbitration = {
      label: 'Emergency has priority over the manual override',
      passed: after.mode === 'EMERGENCY',
      explanation:
        'A manual change to the other axis was already under way, so this request was refused; the emergency was still served.',
    };
  } else {
    arbitration = {
      label: 'Emergency has priority over the manual override',
      passed: false,
      explanation: `Unexpected combination: manual ${manual?.outcome ?? 'missing'}, mode ${after.mode}.`,
    };
  }
  checks.push(arbitration);

  // 4. The junction now works towards the oldest emergency's axis (or holds it in fail-safe).
  if (after.mode === 'DEGRADED') {
    checks.push({
      label: 'Emergency recorded while in fail-safe',
      passed: after.emergency.active,
      explanation: 'Served first once the fault is reset; no green is given while degraded.',
    });
  } else {
    const axis = after.emergency.axis;
    checks.push({
      label: 'Junction serves the emergency',
      passed: after.mode === 'EMERGENCY' && axis !== null && after.goal.aspect === `${axis}_GREEN`,
      explanation:
        axis === null
          ? 'No emergency axis was recorded.'
          : `Goal is ${axis === 'EW' ? 'East–West' : 'North–South'} green for the oldest waiting emergency; minimum green is skipped, clearance never is.`,
    });
  }

  // 5. Safety while it happened, as observed by sampling the junction.
  const all = [before, after, ...samples];
  const conflict = all.some(hasConflict);
  const sequence = aspectSequence(all);
  const illegal = sequence.findIndex(
    (aspect, index) => index > 0 && !allowedStep(sequence[index - 1] as ObservedAspect, aspect),
  );
  checks.push({
    label: 'No conflicting greens; every change went through yellow and all-red',
    passed: !conflict && illegal === -1,
    explanation: conflict
      ? 'A conflicting signal state was observed.'
      : illegal !== -1
        ? `Unexpected step ${String(sequence[illegal - 1])} → ${String(sequence[illegal])} observed.`
        : `Observed ${String(all.length)} snapshots; confirmed signals went ${sequence.join(' → ')}.`,
  });

  return checks;
}
