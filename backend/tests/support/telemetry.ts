import { randomUUID } from 'node:crypto';

import type { Express } from 'express';
import request from 'supertest';

import { uniqueJunctionId } from './test-app.js';

export interface TelemetryBody {
  event_id: string;
  event_type: 'VEHICLE_ARRIVED' | 'VEHICLE_CLEARED';
  junction_id: string;
  vehicle_id: string;
  vehicle_type: 'EMERGENCY' | 'TRUCK' | 'FORKLIFT' | 'EMPLOYEE_VEHICLE';
  direction: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
  sequence_no: number;
  timestamp: string;
}

/** A valid telemetry body with a unique event_id and a current device timestamp. */
export function telemetry(
  junctionId: string,
  overrides: Partial<TelemetryBody> = {},
): TelemetryBody {
  return {
    event_id: `evt-${randomUUID()}`,
    event_type: 'VEHICLE_ARRIVED',
    junction_id: junctionId,
    vehicle_id: 'FL-1',
    vehicle_type: 'FORKLIFT',
    direction: 'NORTH',
    sequence_no: 1,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

export function postTelemetry(app: Express, body: unknown) {
  return request(app)
    .post('/api/telemetry/events')
    .send(body as object);
}

export async function createTestJunction(app: Express, prefix = 'TEL'): Promise<string> {
  const id = uniqueJunctionId(prefix);
  await request(app).post('/api/junctions').send({ junction_id: id, name: id }).expect(201);
  return id;
}
