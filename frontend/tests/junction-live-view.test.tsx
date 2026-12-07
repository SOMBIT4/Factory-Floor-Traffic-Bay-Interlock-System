import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LiveView } from '@/components/junction/junction-live-view';
import { JunctionSnapshotSchema, type JunctionSnapshot } from '@/lib/api/schemas';

// The view also renders the controls, whose queries must not reach a network in unit tests.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => undefined)),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Server time deliberately far from the test machine's clock: countdowns must use it.
const SERVER_NOW = '2026-01-01T12:00:00.000Z';
const at = (offsetMs: number) => new Date(Date.parse(SERVER_NOW) + offsetMs).toISOString();

const queue = (count: number, emergency = 0) => ({
  count,
  emergency_count: emergency,
  oldest_arrival_at: count > 0 ? at(-30_000) : null,
});

function snapshot(overrides: Partial<JunctionSnapshot> = {}): JunctionSnapshot {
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
  // Every fixture must be a valid backend snapshot.
  return JunctionSnapshotSchema.parse({ ...base, ...overrides });
}

function show(data: JunctionSnapshot, stale = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LiveView snapshot={data} receivedAt={Date.now()} stale={stale} />
    </QueryClientProvider>,
  );
}

function approachRow(direction: string) {
  return screen.getByRole('row', { name: new RegExp(`^${direction}`) });
}

describe('LiveView', () => {
  it('shows desired and actual signals, queues and mode as text (UI-002..005)', () => {
    show(snapshot());

    expect(screen.getByText('Automatic mode', { selector: 'span' })).toBeTruthy(); // the badge
    expect(within(approachRow('North')).getAllByText('Green')).toHaveLength(2);
    expect(within(approachRow('North')).getByText('3')).toBeTruthy();
    expect(within(approachRow('East')).getAllByText('Red')).toHaveLength(2);
    expect(within(approachRow('East')).getByText('2')).toBeTruthy();
    expect(screen.getByText('Online')).toBeTruthy();
    expect(screen.getByText('In sync')).toBeTruthy();
    expect(screen.getByText('set by scheduler', { exact: false })).toBeTruthy();
    expect(
      screen.getByRole('img', { name: /North: confirmed Green, commanded Green, 3 waiting/ }),
    ).toBeTruthy();
  });

  it('never shows an unconfirmed state as a colour: actual UNKNOWN is "Unknown" with "?"', () => {
    const { container } = show(
      snapshot({
        mode: 'DEGRADED',
        fault_reason: 'ACK_TIMEOUT',
        sync_status: 'DIVERGED',
        actual: {
          aspect: 'UNKNOWN',
          signals: { NORTH: 'UNKNOWN', SOUTH: 'UNKNOWN', EAST: 'UNKNOWN', WEST: 'UNKNOWN' },
          since: null,
        },
        goal: { aspect: 'ALL_RED', source: 'FAIL_SAFE', since: at(-1_000) },
        scheduling: { ...snapshot().scheduling, green_elapsed_ms: null },
      }),
    );

    expect(within(approachRow('North')).getByText('Unknown')).toBeTruthy();
    expect(within(approachRow('North')).getByText('Green')).toBeTruthy(); // commanded only
    expect(
      [...container.querySelectorAll('svg text')].filter((t) => t.textContent === '?'),
    ).toHaveLength(4);
    expect(
      screen.getByText('Fail-safe: The controller did not acknowledge a command in time'),
    ).toBeTruthy();
    expect(screen.getByText('Diverged')).toBeTruthy();
    expect(screen.getByText('No confirmed green at the moment.')).toBeTruthy();
  });

  it('explains an emergency, and that a fault holds it', () => {
    const emergency = { active: true, axis: 'EW' as const, count: 1 };
    show(snapshot({ mode: 'EMERGENCY', emergency }));
    expect(screen.getByText('Emergency preemption: East–West')).toBeTruthy();
    cleanup();

    show(snapshot({ mode: 'DEGRADED', fault_reason: 'CONTROLLER_OFFLINE', emergency }));
    expect(screen.getByText('Emergency waiting on East–West — held by the fault')).toBeTruthy();
    expect(screen.getByText('Fail-safe: The controller went offline')).toBeTruthy();
  });

  it('counts down with the server clock, not the browser clock', () => {
    show(
      snapshot({
        mode: 'MANUAL',
        manual_override: {
          axis: 'NS',
          expires_at: at(60_000),
          command_id: 'cmd-1',
          operator_id: 'alice',
          suspended: true,
        },
        pending_command: {
          command_id: 'c-9',
          target: 'NS_YELLOW',
          issued_at: at(0),
          ack_deadline: at(3_000),
        },
      }),
    );

    expect(
      screen.getByText('Manual override: North–South green (suspended by emergency)'),
    ).toBeTruthy();
    expect(screen.getByText('Requested by alice; expires in 1 min 0 s.')).toBeTruthy();
    expect(
      screen.getByText('Waiting for the controller to confirm North–South yellow'),
    ).toBeTruthy();
    expect(screen.getByText(/Acknowledgement due in 3\.0 s/)).toBeTruthy();
  });

  it('shows the scheduler inputs: scores, starvation and minimum green', () => {
    show(snapshot());

    expect(screen.getByText(/200 pts · 4 waiting/)).toBeTruthy();
    expect(screen.getByText('Starved — waited 45 s or more, served next')).toBeTruthy();
    expect(screen.getByText('Held for the 10 s minimum green (marker).')).toBeTruthy();
  });

  it('marks everything as out of date when the latest poll failed', () => {
    const { container } = show(snapshot(), true);

    expect(screen.getByText(/Out of date — last received/)).toBeTruthy();
    expect(container.querySelector('[data-stale="true"]')).not.toBeNull();
    expect(screen.queryByText('Live · updates every second')).toBeNull();
  });
});
