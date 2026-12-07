import { apiFetch } from './client';
import {
  CreatedJunctionSchema,
  HealthResponseSchema,
  JunctionListResponseSchema,
  type CreateJunctionRequest,
} from './schemas';

export function getHealth(signal?: AbortSignal) {
  return apiFetch('/api/health', HealthResponseSchema, { acceptStatuses: [503], signal });
}

export async function listJunctions(signal?: AbortSignal) {
  const { junctions } = await apiFetch('/api/junctions', JunctionListResponseSchema, { signal });
  return junctions;
}

export function createJunction(request: CreateJunctionRequest) {
  return apiFetch('/api/junctions', CreatedJunctionSchema, { method: 'POST', body: request });
}
