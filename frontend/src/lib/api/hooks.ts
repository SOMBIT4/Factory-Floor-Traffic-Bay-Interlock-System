'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { isApiError } from './client';
import {
  createJunction,
  getHealth,
  getHistory,
  getJunctionSnapshot,
  getSimulator,
  listJunctions,
} from './endpoints';
import type { CreateJunctionRequest, HistoryFilters } from './schemas';

/** Background polling interval for the health light and the junction list. */
export const LIST_POLL_MS = 5_000;

/** The selected junction's live view: fast enough to show 2 s all-red and 5 s yellow phases. */
export const SNAPSHOT_POLL_MS = 1_000;

export const queryKeys = {
  health: ['health'] as const,
  junctions: ['junctions'] as const,
  snapshot: (junctionId: string) => ['junction', junctionId] as const,
  simulator: (junctionId: string) => ['simulator', junctionId] as const,
  history: (junctionId: string, filters: HistoryFilters) =>
    ['history', junctionId, filters] as const,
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

/**
 * While the operator plays the controller (manual acknowledge) a command must be answered within
 * 3 s, so the view refreshes four times as often to show it without delay.
 */
export const SNAPSHOT_FAST_POLL_MS = 250;

export function useJunctionSnapshot(junctionId: string, fast = false) {
  return useQuery({
    queryKey: queryKeys.snapshot(junctionId),
    queryFn: ({ signal }) => getJunctionSnapshot(junctionId, signal),
    refetchInterval: fast ? SNAPSHOT_FAST_POLL_MS : SNAPSHOT_POLL_MS,
    // A missing junction stays missing; only an unreachable backend is worth one quick retry.
    retry: retryUnreachableOnce,
  });
}

/** The simulated controller's settings for the controller panel (2 s is plenty for settings). */
export function useSimulator(junctionId: string) {
  return useQuery({
    queryKey: queryKeys.simulator(junctionId),
    queryFn: ({ signal }) => getSimulator(junctionId, signal),
    refetchInterval: 2_000,
    retry: retryUnreachableOnce,
  });
}

export const HISTORY_POLL_MS = 3_000;

/** Audit history, newest first; older pages via the backend's keyset cursor. */
export function useHistory(junctionId: string, filters: HistoryFilters, autoRefresh: boolean) {
  return useInfiniteQuery({
    queryKey: queryKeys.history(junctionId, filters),
    queryFn: ({ pageParam, signal }) => getHistory(junctionId, filters, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    refetchInterval: autoRefresh ? HISTORY_POLL_MS : false,
    retry: retryUnreachableOnce,
  });
}
