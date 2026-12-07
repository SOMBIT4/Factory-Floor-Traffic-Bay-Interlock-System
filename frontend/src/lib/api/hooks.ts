'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { isApiError } from './client';
import { createJunction, getHealth, getJunctionSnapshot, listJunctions } from './endpoints';
import type { CreateJunctionRequest } from './schemas';

/** Background polling interval for the health light and the junction list. */
export const LIST_POLL_MS = 5_000;

/** The selected junction's live view: fast enough to show 2 s all-red and 5 s yellow phases. */
export const SNAPSHOT_POLL_MS = 1_000;

export const queryKeys = {
  health: ['health'] as const,
  junctions: ['junctions'] as const,
  snapshot: (junctionId: string) => ['junction', junctionId] as const,
};

/** Retry once, and only when the backend did not answer (never on a 4xx/contract error). */
export function retryUnreachableOnce(failureCount: number, error: Error): boolean {
  return failureCount < 1 && isApiError(error) && error.kind === 'unreachable';
}

export function useHealth() {
  return useQuery({
    queryKey: queryKeys.health,
    queryFn: ({ signal }) => getHealth(signal),
    refetchInterval: LIST_POLL_MS,
    retry: false,
  });
}

export function useJunctions() {
  return useQuery({
    queryKey: queryKeys.junctions,
    queryFn: ({ signal }) => listJunctions(signal),
    refetchInterval: LIST_POLL_MS,
    retry: retryUnreachableOnce,
  });
}

export function useCreateJunction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateJunctionRequest) => createJunction(request),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.junctions }),
  });
}

export function useJunctionSnapshot(junctionId: string) {
  return useQuery({
    queryKey: queryKeys.snapshot(junctionId),
    queryFn: ({ signal }) => getJunctionSnapshot(junctionId, signal),
    refetchInterval: SNAPSHOT_POLL_MS,
    // A missing junction stays missing; only an unreachable backend is worth one quick retry.
    retry: retryUnreachableOnce,
  });
}
