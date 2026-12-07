import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';

import { feedbackFromError } from '@/components/controls/control-kit';
import { ApiError } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/hooks';
import { arrivalEvent, clearanceEvent, newVehicleId, serverNowIso } from '@/lib/console-actions';
import { trackVehicle, untrackVehicle } from '@/lib/console-store';

import { makeSnapshot } from './fixtures';

afterEach(() => {
  window.localStorage.clear();
});

describe('telemetry events built by the console', () => {
  it('uses unique ids, sequence 1 for arrivals and 2 for clearances', () => {
    const base = {
      junctionId: 'JUNCTION_T',
      vehicleId: newVehicleId('TRUCK'),
      vehicleType: 'TRUCK' as const,
      direction: 'EAST' as const,
      timestamp: '2026-01-01T12:00:00.000Z',
    };
    const arrival = arrivalEvent(base);
    const clearance = clearanceEvent(base);

    expect(arrival).toMatchObject({ event_type: 'VEHICLE_ARRIVED', sequence_no: 1 });
    expect(clearance).toMatchObject({ event_type: 'VEHICLE_CLEARED', sequence_no: 2 });
    expect(arrival.event_id).not.toBe(clearance.event_id);
    expect(arrival.vehicle_id).toMatch(/^TRUCK-[0-9a-f]{6}$/);
    expect(arrivalEvent(base).event_id).not.toBe(arrival.event_id);
  });

  it("timestamps follow the backend's clock, not the browser's", () => {
    const client = new QueryClient();
    client.setQueryData(
      queryKeys.snapshot('JUNCTION_T'),
      makeSnapshot({ server_time: '2026-01-01T12:00:00.000Z' }),
    );
    const iso = serverNowIso(client, 'JUNCTION_T');
    expect(iso.startsWith('2026-01-01T12:00:0')).toBe(true);
  });
});

describe('vehicles remembered by the console', () => {
  it('are kept per junction and survive invalid storage content', () => {
    trackVehicle('J_ONE', {
      vehicle_id: 'TRUCK-1',
      vehicle_type: 'TRUCK',
      direction: 'NORTH',
      arrived_at: '2026-01-01T12:00:00.000Z',
    });
    expect(JSON.parse(window.localStorage.getItem('fti.vehicles.J_ONE') ?? '[]')).toHaveLength(1);
    expect(window.localStorage.getItem('fti.vehicles.J_TWO')).toBeNull();

    untrackVehicle('J_ONE', 'TRUCK-1');
    expect(JSON.parse(window.localStorage.getItem('fti.vehicles.J_ONE') ?? '[]')).toEqual([]);

    window.localStorage.setItem('fti.vehicles.J_BAD', '{not json');
    untrackVehicle('J_BAD', 'nothing'); // must not throw
    expect(window.localStorage.getItem('fti.vehicles.J_BAD')).toBe('[]');
  });
});

describe('feedbackFromError', () => {
  it('turns a 409 into a refusal in operator words, keeping the code', () => {
    const feedback = feedbackFromError(
      new ApiError({ kind: 'http', status: 409, code: 'EMERGENCY_ACTIVE', message: 'raw' }),
    );
    expect(feedback).toEqual({
      tone: 'refused',
      text: 'An emergency vehicle has priority; manual control is refused until it has cleared.',
      detail: 'EMERGENCY_ACTIVE',
    });
  });

  it('reports other failures as errors with the request id', () => {
    const feedback = feedbackFromError(
      new ApiError({
        kind: 'http',
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database unavailable',
        requestId: 'req-9',
      }),
    );
    expect(feedback).toEqual({
      tone: 'error',
      text: 'Database unavailable',
      detail: 'SERVICE_UNAVAILABLE · request req-9',
    });
  });
});
