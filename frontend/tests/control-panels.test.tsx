import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ControllerPanel } from '@/components/controls/controller-panel';
import { TrafficPanel } from '@/components/controls/traffic-panel';

import { at, jsonResponse, makeSnapshot } from './fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

type Body = Record<string, unknown>;
const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body)) as Body;

describe('TrafficPanel', () => {
  it('sends an arrival for the chosen approach and type, then clears that vehicle', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Body;
      return Promise.resolve(
        jsonResponse(200, {
          event_id: body.event_id,
          junction_id: body.junction_id,
          vehicle_id: body.vehicle_id,
          event_type: body.event_type,
          outcome:
            body.event_type === 'VEHICLE_ARRIVED' ? 'ARRIVAL_RECORDED' : 'CLEARANCE_RECORDED',
          duplicate: false,
          received_at: at(0),
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    render(wrap(<TrafficPanel junctionId="JUNCTION_T" />));

    fireEvent.click(screen.getByRole('button', { name: 'West' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forklift' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vehicle arrives' }));

    expect(await screen.findByText('Arrival recorded: Forklift from West')).toBeTruthy();
    const arrival = bodyOf(fetchMock.mock.calls[0] as unknown[]);
    expect(arrival).toMatchObject({
      event_type: 'VEHICLE_ARRIVED',
      junction_id: 'JUNCTION_T',
      vehicle_type: 'FORKLIFT',
      direction: 'WEST',
      sequence_no: 1,
    });

    const clear = await screen.findByRole('button', {
      name: `Clear ${String(arrival.vehicle_id)}`,
    });
    fireEvent.click(clear);

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: `Clear ${String(arrival.vehicle_id)}` }),
      ).toBeNull();
    });
    const clearance = bodyOf(fetchMock.mock.calls[1] as unknown[]);
    expect(clearance).toMatchObject({
      event_type: 'VEHICLE_CLEARED',
      vehicle_id: arrival.vehicle_id,
      direction: 'WEST',
      sequence_no: 2,
    });
  });

  it('sends emergency vehicles with their own button', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse(409, {
          error: { code: 'VEHICLE_STATE_CONFLICT', message: 'conflict', request_id: 'r1' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(wrap(<TrafficPanel junctionId="JUNCTION_T" />));

    fireEvent.click(screen.getByRole('button', { name: 'Emergency vehicle arrives' }));

    expect(
      await screen.findByText('This vehicle is already waiting on a different approach.'),
    ).toBeTruthy();
    expect(bodyOf(fetchMock.mock.calls[0] as unknown[])).toMatchObject({
      vehicle_type: 'EMERGENCY',
      direction: 'NORTH',
    });
  });
});

const SIMULATOR = {
  junction_id: 'JUNCTION_T',
  mode: 'MANUAL_ACK',
  latency_ms: 250,
  online: true,
  next_response: null,
  displayed_aspect: 'NS_GREEN',
  recent_commands: [],
};

describe('ControllerPanel', () => {
  it('ACK and NACK are disabled when no command is waiting', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse(200, SIMULATOR))),
    );
    render(wrap(<ControllerPanel snapshot={makeSnapshot()} serverNow={Date.parse(at(0))} />));

    expect(await screen.findByText('No command waiting for acknowledgement.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ACK' })).toBeNull();
  });

  it('acknowledges exactly the pending command', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/api/controller/ack')
          ? jsonResponse(200, {
              junction_id: 'JUNCTION_T',
              command_id: 'cmd-42',
              status: 'ACK',
              result: 'APPLIED',
            })
          : jsonResponse(200, SIMULATOR),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const snapshot = makeSnapshot({
      pending_command: {
        command_id: 'cmd-42',
        target: 'NS_YELLOW',
        issued_at: at(0),
        ack_deadline: at(3_000),
      },
    });
    render(wrap(<ControllerPanel snapshot={snapshot} serverNow={Date.parse(at(1_000))} />));

    expect(await screen.findByText('2.0 s left')).toBeTruthy();
    const ack = screen.getByRole('button', { name: 'ACK' }) as HTMLButtonElement;
    await waitFor(() => {
      expect(ack.disabled).toBe(false);
    });
    fireEvent.click(ack);

    expect(await screen.findByText('ACK sent: Applied')).toBeTruthy();
    const ackCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/ack'));
    expect(bodyOf(ackCall as unknown[])).toMatchObject({
      junction_id: 'JUNCTION_T',
      command_id: 'cmd-42',
      status: 'ACK',
    });
  });
});
