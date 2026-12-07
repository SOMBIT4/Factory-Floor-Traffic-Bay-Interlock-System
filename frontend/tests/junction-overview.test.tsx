import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { JunctionOverview } from '@/components/console/junction-overview';
import type { JunctionSummary } from '@/lib/api/schemas';

afterEach(cleanup);

const JUNCTION: JunctionSummary = {
  junction_id: 'JUNCTION_A',
  name: 'Main gate',
  mode: 'DEGRADED',
  desired_aspect: 'ALL_RED',
  actual_aspect: 'UNKNOWN',
  controller_status: 'OFFLINE',
  sync_status: 'UNKNOWN',
  queued_vehicles: 7,
  updated_at: '2026-12-07T01:00:00.000Z',
};

describe('JunctionOverview', () => {
  it('shows every status as text (never colour alone)', () => {
    render(<JunctionOverview junction={JUNCTION} receivedAt={Date.now()} />);

    expect(screen.getByText('Degraded')).toBeTruthy();
    expect(screen.getByText('Offline')).toBeTruthy();
    expect(screen.getByText('Fault: fail-safe, operator reset needed')).toBeTruthy();
    expect(screen.getByText('Unknown', { selector: 'dd' })).toBeTruthy(); // actual signals
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.queryByText(/Out of date/)).toBeNull();
  });

  it('marks the last known values as out of date when the latest refresh failed', () => {
    const { container } = render(
      <JunctionOverview junction={JUNCTION} receivedAt={Date.now()} stale />,
    );

    expect(screen.getByText(/Out of date — last received/)).toBeTruthy();
    expect(container.querySelector('[data-stale="true"]')).not.toBeNull();
  });
});
