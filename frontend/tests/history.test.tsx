import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { filtersFromParams, paramsFromFilters } from '@/components/history/history-filters';
import { HistoryTable } from '@/components/history/history-table';
import { JunctionHistoryView } from '@/components/history/junction-history-view';
import { historyQuery } from '@/lib/api/endpoints';
import type { HistoryEntry } from '@/lib/api/schemas';
import { summarize } from '@/lib/audit-events';

import { jsonResponse } from './fixtures';

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  search: '',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => '/junctions/JUNCTION_T/history',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  navigation.replace.mockReset();
  navigation.search = '';
});

const entry = (id: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  event_type: 'GOAL_CHANGED',
  actor: 'scheduler',
  direction: null,
  mode: 'AUTOMATIC',
  details: {
    from: 'ALL_RED',
    to: 'NS_GREEN',
    reason: 'SCORE_ADVANTAGE',
    details: { scheduling: { NS: { score: 120 }, EW: { score: 30 } } },
  },
  request_id: null,
  occurred_at: '2026-01-01T12:00:00.000Z',
  ...overrides,
});

describe('history filters', () => {
  it('build the backend query: limit always, empty filters left out, cursor for older pages', () => {
    expect(historyQuery({})).toBe('limit=50');
    expect(historyQuery({ event_type: 'FAULT_DETECTED', direction: 'EAST' }, '484')).toBe(
      'limit=50&event_type=FAULT_DETECTED&direction=EAST&cursor=484',
    );
  });

  it('round-trip through the URL and ignore invalid values', () => {
    const filters = { event_type: 'MODE_CHANGED', mode: 'DEGRADED' as const };
    expect(filtersFromParams(new URLSearchParams(paramsFromFilters(filters)))).toEqual(filters);
    expect(
      filtersFromParams(new URLSearchParams('direction=UP&mode=TURBO&from=not-a-date&type=X')),
    ).toEqual({ event_type: 'X' });
  });
});

describe('summarize', () => {
  it.each([
    [entry('1'), 'Goal all red → North–South green: score advantage (NS 120 vs EW 30 pts)'],
    [
      entry('2', { event_type: 'FAULT_DETECTED', details: { fault: 'ACK_TIMEOUT' } }),
      'Fault: no acknowledgement in time → fail-safe',
    ],
    [
      entry('3', {
        event_type: 'VEHICLE_CLEARED',
        details: {
          vehicle_type: 'TRUCK',
          vehicle_id: 'T-1',
          waited_ms: 14461,
          outcome: 'CLEARANCE_RECORDED',
        },
      }),
      'Truck T-1 cleared after waiting 14.5 s',
    ],
    [
      entry('4', {
        event_type: 'MANUAL_OVERRIDE_REJECTED',
        details: { axis: 'NS', code: 'EMERGENCY_ACTIVE' },
      }),
      'Manual North–South green refused: emergency active',
    ],
    [
      entry('5', {
        event_type: 'COMMAND_CONFIRMED',
        details: { aspect: 'EW_GREEN', latency_ms: 265 },
      }),
      'Controller confirmed East–West green in 265 ms',
    ],
    [
      entry('6', { event_type: 'FAULT_RESET_REJECTED', details: { unmet: ['CONTROLLER_ONLINE'] } }),
      'Fault reset refused: not yet controller online',
    ],
    [entry('7', { event_type: 'SOMETHING_NEW', details: {} }), 'something new'],
  ])('%#: %s', (input, expected) => {
    expect(summarize(input)).toBe(expected);
  });
});

describe('HistoryTable', () => {
  it('shows the summary, mode and actor, and expands a row to its details', () => {
    render(
      <HistoryTable
        entries={[entry('9', { request_id: 'req-1' })]}
        now={Date.parse('2026-01-01T12:00:12.000Z')}
      />,
    );

    expect(screen.getByText('Goal changed')).toBeTruthy();
    expect(screen.getByText(/score advantage/)).toBeTruthy();
    expect(screen.getByText('12 s ago')).toBeTruthy();
    expect(screen.getByText('scheduler')).toBeTruthy();

    const toggle = screen.getByRole('button', { name: /Show details of Goal changed/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('req-1')).toBeTruthy();
    expect(screen.getByText(/"reason": "SCORE_ADVANTAGE"/)).toBeTruthy();
  });
});

describe('JunctionHistoryView', () => {
  function renderView() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <JunctionHistoryView junctionId="JUNCTION_T" />
      </QueryClientProvider>,
    );
  }

  it('applies URL filters to the request and loads older pages with the cursor', async () => {
    navigation.search = 'type=GOAL_CHANGED&mode=AUTOMATIC';
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url.includes('cursor=1')
          ? jsonResponse(200, {
              junction_id: 'JUNCTION_T',
              entries: [entry('0')],
              next_cursor: null,
            })
          : jsonResponse(200, {
              junction_id: 'JUNCTION_T',
              entries: [entry('2'), entry('1')],
              next_cursor: '1',
            }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderView();

    expect(await screen.findByText('Showing 2 entries, newest first')).toBeTruthy();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'event_type=GOAL_CHANGED&mode=AUTOMATIC',
    );
    expect(screen.getByText('Filtered')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Load older entries' }));
    expect(await screen.findByText('Showing 3 entries, newest first')).toBeTruthy();
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('cursor=1'))).toBe(true);
    expect(screen.getByText('Beginning of the history reached.')).toBeTruthy();
  });

  it('writes filter changes to the URL and offers to clear an empty filtered result', async () => {
    navigation.search = 'direction=WEST';
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, { junction_id: 'JUNCTION_T', entries: [], next_cursor: null }),
        ),
      ),
    );
    renderView();

    expect(await screen.findByText('No entries match these filters.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'DEGRADED' } });
    expect(navigation.replace).toHaveBeenCalledWith(
      '/junctions/JUNCTION_T/history?direction=WEST&mode=DEGRADED',
      { scroll: false },
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[1] as HTMLElement);
    await waitFor(() => {
      expect(navigation.replace).toHaveBeenLastCalledWith('/junctions/JUNCTION_T/history', {
        scroll: false,
      });
    });
  });
});
