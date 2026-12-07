'use client';

import { useQueryClient } from '@tanstack/react-query';
import { HistoryIcon } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { ErrorBanner } from '@/components/console/error-banner';
import {
  filtersFromParams,
  HistoryFiltersBar,
  paramsFromFilters,
} from '@/components/history/history-filters';
import { HistoryTable } from '@/components/history/history-table';
import { Button } from '@/components/ui/button';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import { queryKeys, useHistory } from '@/lib/api/hooks';
import type { HistoryFilters, JunctionSnapshot } from '@/lib/api/schemas';

/** The backend's "now" from the cached snapshot, so "12 s ago" is not skewed by the PC clock. */
function useServerNowFromCache(junctionId: string): number {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const state = queryClient.getQueryState<JunctionSnapshot>(queryKeys.snapshot(junctionId));
  if (!state?.data) return now;
  return Date.parse(state.data.server_time) + Math.max(0, now - state.dataUpdatedAt);
}

/** Filterable audit and event history of one junction (UI-012). */
export function JunctionHistoryView({ junctionId }: { junctionId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = useMemo(
    () => filtersFromParams(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );
  const [autoRefresh, setAutoRefresh] = useState(true);
  const history = useHistory(junctionId, filters, autoRefresh);
  const now = useServerNowFromCache(junctionId);

  function setFilters(next: HistoryFilters) {
    const query = paramsFromFilters(next);
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const entries = history.data?.pages.flatMap((page) => page.entries) ?? [];
  const filtered = Object.keys(filters).length > 0;
  const stale = history.isError && history.data !== undefined;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 border-b border-zinc-100 bg-gradient-to-b from-white to-slate-50/60">
        <div>
          <CardTitle className="flex items-center gap-2">
            <HistoryIcon aria-hidden="true" className="size-4 text-zinc-500" />
            Audit history
          </CardTitle>
          <p className="mt-1 text-xs text-zinc-500">
            Every decision is recorded with its reason and actor. The log is append-only: entries
            can never be edited or deleted.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-zinc-700">
          <input
            type="checkbox"
            className="size-4 accent-zinc-900"
            checked={autoRefresh}
            onChange={(event) => {
              setAutoRefresh(event.target.checked);
            }}
          />
          Auto-refresh every 3 s
        </label>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-4">
        <HistoryFiltersBar filters={filters} onChange={setFilters} />

        {stale && <ErrorBanner error={history.error} />}

        {history.isPending ? (
          <div aria-busy="true" aria-label="Loading history" className="flex flex-col gap-2">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-9 w-full" />
            ))}
          </div>
        ) : !history.data ? (
          isApiError(history.error) && history.error.code === 'JUNCTION_NOT_FOUND' ? (
            <p className="text-sm text-zinc-600">There is no junction &quot;{junctionId}&quot;.</p>
          ) : (
            <ErrorBanner error={history.error} title="Could not load the history" />
          )
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-md border border-dashed border-zinc-300 p-6">
            <p className="font-medium text-zinc-900">
              {filtered ? 'No entries match these filters.' : 'No history yet.'}
            </p>
            {filtered && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFilters({});
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <div
            className={stale ? 'opacity-50 saturate-50' : undefined}
            data-stale={stale || undefined}
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
              <span>
                Showing {entries.length} {entries.length === 1 ? 'entry' : 'entries'}, newest first
              </span>
              {filtered && <Badge tone="info">Filtered</Badge>}
              {stale && <Badge tone="warn">Out of date</Badge>}
            </div>
            <HistoryTable entries={entries} now={now} />
            <div className="mt-3 flex items-center gap-3">
              {history.hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={history.isFetchingNextPage}
                  onClick={() => void history.fetchNextPage()}
                >
                  {history.isFetchingNextPage ? 'Loading…' : 'Load older entries'}
                </Button>
              ) : (
                <span className="text-xs text-zinc-500">Beginning of the history reached.</span>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
