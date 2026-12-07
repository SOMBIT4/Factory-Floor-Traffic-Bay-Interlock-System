'use client';

import { TrafficConeIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';

import { CreateJunctionDialog } from '@/components/console/create-junction-dialog';
import { ErrorBanner } from '@/components/console/error-banner';
import { HealthIndicator } from '@/components/console/health-indicator';
import { JunctionSwitcher } from '@/components/console/junction-switcher';
import { JunctionTabs, type JunctionView } from '@/components/console/junction-tabs';
import { JunctionHistoryView } from '@/components/history/junction-history-view';
import { JunctionLiveView } from '@/components/junction/junction-live-view';
import { Alert, Card, CardContent, Skeleton } from '@/components/ui/primitives';
import { useJunctions } from '@/lib/api/hooks';
import { JUNCTION_ID_PATTERN } from '@/lib/api/schemas';

/**
 * Header (health, junction switcher, create) and the selected junction's main area.
 * Without `selectedId` (the `/` route) it forwards to the first junction, or invites the
 * operator to create one.
 */
export function ConsoleShell({
  selectedId,
  view = 'live',
}: {
  selectedId?: string;
  view?: JunctionView;
}) {
  const router = useRouter();
  const junctions = useJunctions();
  const list = junctions.data;
  const firstId = list?.[0]?.junction_id;

  useEffect(() => {
    if (selectedId === undefined && firstId !== undefined) {
      router.replace(`/junctions/${encodeURIComponent(firstId)}`);
    }
  }, [selectedId, firstId, router]);

  let main: ReactNode;
  if (selectedId !== undefined) {
    // The live view loads the junction itself (and reports "not found"), independent of the list.
    main = JUNCTION_ID_PATTERN.test(selectedId) ? (
      <>
        <JunctionTabs junctionId={selectedId} view={view} />
        {view === 'history' ? (
          <JunctionHistoryView key={selectedId} junctionId={selectedId} />
        ) : (
          <JunctionLiveView key={selectedId} junctionId={selectedId} />
        )}
      </>
    ) : (
      <Alert tone="warn">
        <div>
          <p className="font-semibold">Junction not found</p>
          <p className="mt-0.5">&quot;{selectedId}&quot; is not a valid junction id.</p>
        </div>
      </Alert>
    );
  } else if (junctions.isPending) {
    main = <LoadingCard />;
  } else if (!list) {
    main = <ErrorBanner error={junctions.error} title="Could not load junctions" />;
  } else {
    main = list.length === 0 ? <EmptyState /> : <LoadingCard />;
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b border-zinc-200 bg-gradient-to-b from-white to-slate-50/80">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <TrafficConeIcon aria-hidden="true" className="size-6 text-amber-600" />
            <div>
              <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
                Operator console
              </p>
              <p className="text-sm font-semibold text-zinc-900">
                Factory Floor Traffic &amp; Bay Interlock
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <HealthIndicator />
            <JunctionSwitcher
              junctions={list ?? []}
              selectedId={selectedId}
              disabled={!list}
              loading={junctions.isPending}
            />
            <CreateJunctionDialog />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
        {/* A failed background refresh keeps the last data on screen and explains why. */}
        {selectedId === undefined && list && junctions.error && (
          <ErrorBanner error={junctions.error} />
        )}
        {main}
      </main>
    </div>
  );
}

/** Static placeholder while route params resolve (no data hooks, so no side effects). */
export function ConsoleLoading() {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
      <LoadingCard />
    </main>
  );
}

function LoadingCard() {
  return (
    <Card aria-busy="true" aria-label="Loading">
      <CardContent className="flex flex-col gap-3 pt-5">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-24 w-full" />
      </CardContent>
    </Card>
  );
}

function EmptyState() {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 pt-5">
        <p className="text-lg font-semibold text-zinc-900">No junctions yet</p>
        <p className="text-sm text-zinc-600">
          Create the first junction to start monitoring and controlling its signals.
        </p>
        <CreateJunctionDialog label="Create junction" />
      </CardContent>
    </Card>
  );
}
