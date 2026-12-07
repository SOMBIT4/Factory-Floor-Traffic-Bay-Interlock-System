import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { JunctionSwitcher } from '@/components/console/junction-switcher';
import type { JunctionSummary } from '@/lib/api/schemas';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/junctions/JUNCTION_B',
}));

afterEach(() => {
  cleanup();
  push.mockReset();
});

function summary(junction_id: string, name: string): JunctionSummary {
  return {
    junction_id,
    name,
    mode: 'AUTOMATIC',
    desired_aspect: 'ALL_RED',
    actual_aspect: 'ALL_RED',
    controller_status: 'ONLINE',
    sync_status: 'IN_SYNC',
    queued_vehicles: 0,
    updated_at: '2026-12-07T01:00:00.000Z',
  };
}

const JUNCTIONS = [summary('JUNCTION_A', 'Main gate'), summary('JUNCTION_B', 'Loading bay')];

describe('JunctionSwitcher', () => {
  it('shows every junction and selects the one in the URL', () => {
    render(<JunctionSwitcher junctions={JUNCTIONS} selectedId="JUNCTION_B" />);

    const select = screen.getByLabelText('Junction') as HTMLSelectElement;
    expect(select.value).toBe('JUNCTION_B');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'JUNCTION_A — Main gate',
      'JUNCTION_B — Loading bay',
    ]);
  });

  it('navigates to the chosen junction (URL-encoded)', () => {
    render(<JunctionSwitcher junctions={JUNCTIONS} selectedId="JUNCTION_B" />);

    fireEvent.change(screen.getByLabelText('Junction'), { target: { value: 'JUNCTION_A' } });

    expect(push).toHaveBeenCalledWith('/junctions/JUNCTION_A');
  });

  it('prompts for a choice when the URL names an unknown junction, and is disabled when empty', () => {
    const { rerender } = render(<JunctionSwitcher junctions={JUNCTIONS} selectedId="NOPE" />);
    expect((screen.getByLabelText('Junction') as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('option', { name: 'Select a junction' })).toBeTruthy();

    rerender(<JunctionSwitcher junctions={[]} />);
    expect((screen.getByLabelText('Junction') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByRole('option', { name: 'No junctions yet' })).toBeTruthy();
  });
});

describe('JunctionSwitcher while loading', () => {
  it('says the list is loading instead of "No junctions yet"', () => {
    render(<JunctionSwitcher junctions={[]} disabled loading />);
    expect(screen.getByRole('option', { name: 'Loading junctions…' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'No junctions yet' })).toBeNull();
  });
});
