import { JunctionSnapshotSchema, type JunctionSnapshot } from '@/lib/api/schemas';

/** A valid backend snapshot (parsed with the real schema) with optional overrides. */
export const SERVER_NOW = '2026-01-01T12:00:00.000Z';
export const at = (offsetMs: number) => new Date(Date.parse(SERVER_NOW) + offsetMs).toISOString();

const queue = (count: number, emergency = 0) => ({
  count,
  emergency_count: emergency,
  oldest_arrival_at: count > 0 ? at(-30_000) : null,
});

export function makeSnapshot(overrides: Partial<JunctionSnapshot> = {}): JunctionSnapshot {
  const base: JunctionSnapshot = {
    junction_id: 'JUNCTION_T',
    name: 'Test bay',
    config: { yellow_ms: 5000, all_red_ms: 2000, min_green_ms: 10000, max_green_ms: 60000 },
    mode: 'AUTOMATIC',
    desired: {
      aspect: 'NS_GREEN',
      signals: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' },
      since: at(-4_000),
    },
    actual: {
      aspect: 'NS_GREEN',
      signals: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' },
      since: at(-4_000),
    },
    goal: { aspect: 'NS_GREEN', source: 'SCHEDULER', since: at(-12_000) },
    pending_command: null,
    emergency: { active: false, axis: null, count: 0 },
    manual_override: null,
    controller_status: 'ONLINE',
    sync_status: 'IN_SYNC',
    queues: { NORTH: queue(3), SOUTH: queue(1), EAST: queue(2), WEST: queue(0) },
    scheduling: {
      NS: { count: 4, emergency_count: 0, score: 200, oldest_wait_s: 30, starved: false },
      EW: { count: 2, emergency_count: 0, score: 80, oldest_wait_s: 50, starved: true },
      green_elapsed_ms: 4_000,
    },
    fault_reason: null,
    revision: 7,
    created_at: at(-3_600_000),
    updated_at: at(-4_000),
    server_time: SERVER_NOW,
  };
  return JunctionSnapshotSchema.parse({ ...base, ...overrides });
}

const SIGNALS = {
  ALL_RED: { NORTH: 'RED', SOUTH: 'RED', EAST: 'RED', WEST: 'RED' },
  NS_GREEN: { NORTH: 'GREEN', SOUTH: 'GREEN', EAST: 'RED', WEST: 'RED' },
  NS_YELLOW: { NORTH: 'YELLOW', SOUTH: 'YELLOW', EAST: 'RED', WEST: 'RED' },
  EW_GREEN: { NORTH: 'RED', SOUTH: 'RED', EAST: 'GREEN', WEST: 'GREEN' },
  EW_YELLOW: { NORTH: 'RED', SOUTH: 'RED', EAST: 'YELLOW', WEST: 'YELLOW' },
} as const;

/** A snapshot whose confirmed signals show the given aspect. */
export function withActual(
  aspect: keyof typeof SIGNALS,
  overrides: Partial<JunctionSnapshot> = {},
): JunctionSnapshot {
  return makeSnapshot({
    actual: { aspect, signals: { ...SIGNALS[aspect] }, since: at(-1_000) },
    ...overrides,
  });
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
