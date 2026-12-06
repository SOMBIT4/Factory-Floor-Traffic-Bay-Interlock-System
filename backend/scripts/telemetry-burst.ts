/**
 * Manual concurrency check against a RUNNING backend (not used by automated tests).
 *
 *   npm run telemetry:burst -- [--url http://localhost:4000] [--junction JUNCTION_A] [--vehicles 25]
 *
 * Phase 1 sends one arrival per vehicle, every event twice, all in parallel and shuffled.
 * Phase 2 sends one clearance per vehicle the same way. After each phase the script reads the
 * junction snapshot and checks: each event applied exactly once (the rest are duplicates), the
 * queue rose by exactly the number of vehicles and then returned to its starting value.
 * Vehicle ids are unique per run, so the script can be repeated safely.
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:4000' },
    junction: { type: 'string', default: 'JUNCTION_A' },
    vehicles: { type: 'string', default: '25' },
  },
});

const baseUrl = values.url.replace(/\/$/, '');
const junctionId = values.junction;
const vehicleCount = Number(values.vehicles);
if (!Number.isInteger(vehicleCount) || vehicleCount < 1 || vehicleCount > 500) {
  throw new Error('--vehicles must be an integer between 1 and 500');
}

const DIRECTIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
const TYPES = ['TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const;
const run = randomUUID().slice(0, 8);

interface Reply {
  status: number;
  outcome: string;
  duplicate: boolean;
}

async function post(body: object): Promise<Reply> {
  const response = await fetch(`${baseUrl}/api/telemetry/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await response.json()) as {
    outcome?: string;
    duplicate?: boolean;
    error?: { code: string };
  };
  return {
    status: response.status,
    outcome: json.outcome ?? json.error?.code ?? 'UNKNOWN',
    duplicate: json.duplicate ?? false,
  };
}

async function totalQueue(): Promise<number> {
  const response = await fetch(`${baseUrl}/api/junctions/${junctionId}`);
  if (!response.ok)
    throw new Error(`GET junction ${junctionId} failed: ${String(response.status)}`);
  const snapshot = (await response.json()) as { queues: Record<string, { count: number }> };
  return Object.values(snapshot.queues).reduce((sum, queue) => sum + queue.count, 0);
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

function events(type: 'VEHICLE_ARRIVED' | 'VEHICLE_CLEARED', sequenceNo: number) {
  return Array.from({ length: vehicleCount }, (_, i) => ({
    event_id: `burst-${run}-${type === 'VEHICLE_ARRIVED' ? 'a' : 'c'}-${String(i)}`,
    event_type: type,
    junction_id: junctionId,
    vehicle_id: `BURST-${run}-${String(i)}`,
    vehicle_type: TYPES[i % TYPES.length],
    direction: DIRECTIONS[i % DIRECTIONS.length],
    sequence_no: sequenceNo,
    timestamp: new Date().toISOString(),
  }));
}

let failures = 0;
function check(label: string, ok: boolean): void {
  if (!ok) failures += 1;
  console.info(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`);
}

async function phase(
  name: string,
  batch: object[],
  expectedOutcome: string,
  expectedQueue: number,
) {
  const requests = shuffle([...batch, ...batch]); // every event sent twice
  const started = performance.now();
  const replies = await Promise.all(requests.map(post));
  const elapsed = Math.round(performance.now() - started);

  const tally = new Map<string, number>();
  for (const reply of replies) {
    const key = `${String(reply.status)} ${reply.outcome}${reply.duplicate ? ' (duplicate)' : ''}`;
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  console.info(`\n${name}: ${String(requests.length)} parallel requests in ${String(elapsed)} ms`);
  for (const [key, count] of [...tally].sort())
    console.info(`  ${String(count).padStart(4)} x ${key}`);

  const applied = replies.filter((r) => r.status === 200 && !r.duplicate);
  const duplicates = replies.filter((r) => r.status === 200 && r.duplicate);
  check(
    `every event applied exactly once (${String(applied.length)}/${String(vehicleCount)})`,
    applied.length === vehicleCount,
  );
  check(
    `every resend answered as duplicate (${String(duplicates.length)}/${String(vehicleCount)})`,
    duplicates.length === vehicleCount,
  );
  check(
    `all applied events are ${expectedOutcome}`,
    applied.every((r) => r.outcome === expectedOutcome),
  );
  const queue = await totalQueue();
  check(
    `total queue is ${String(expectedQueue)} (actual ${String(queue)})`,
    queue === expectedQueue,
  );
}

console.info(
  `Telemetry burst against ${baseUrl}, junction ${junctionId}, ${String(vehicleCount)} vehicles (run ${run})`,
);
const before = await totalQueue();
console.info(`Queue before: ${String(before)}`);

await phase(
  'Phase 1: arrivals',
  events('VEHICLE_ARRIVED', 1),
  'ARRIVAL_RECORDED',
  before + vehicleCount,
);
await phase('Phase 2: clearances', events('VEHICLE_CLEARED', 2), 'CLEARANCE_RECORDED', before);

console.info(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) FAILED.`);
process.exitCode = failures === 0 ? 0 : 1;
