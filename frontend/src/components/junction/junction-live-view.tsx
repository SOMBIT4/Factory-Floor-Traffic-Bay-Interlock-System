'use client';

import { RadioIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';

import { ErrorBanner } from '@/components/console/error-banner';
import { ConsoleControls } from '@/components/controls/console-controls';
import {
  ASPECT_LABELS,
  COLOUR_LABELS,
  CONTROLLER_LABELS,
  DIRECTION_LABELS,
  GOAL_SOURCE_LABELS,
  MODE_LABELS,
  SYNC_LABELS,
} from '@/components/console/status-labels';
import { IntersectionGraphic } from '@/components/junction/intersection-graphic';
import { bannersFor, JunctionBanners } from '@/components/junction/junction-banners';
import { SchedulingPanel } from '@/components/junction/scheduling-panel';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@/components/ui/primitives';
import { isApiError } from '@/lib/api/client';
import { useJunctionSnapshot, useSimulator } from '@/lib/api/hooks';
import { DIRECTIONS, type JunctionSnapshot, type SignalColour } from '@/lib/api/schemas';
import { formatDuration, useServerNow } from '@/lib/server-clock';
import { cn } from '@/lib/utils';

/** Live view of one junction, polled every second (UI-002..006). */
export function JunctionLiveView({ junctionId }: { junctionId: string }) {
  const simulator = useSimulator(junctionId);
  const query = useJunctionSnapshot(junctionId, simulator.data?.mode === 'MANUAL_ACK');

  if (query.isPending) return <LiveViewSkeleton />;
  if (!query.data) {
    if (isApiError(query.error) && query.error.code === 'JUNCTION_NOT_FOUND') {
      return (
        <Alert tone="warn">
          <div>
            <p className="font-semibold">Junction not found</p>
            <p className="mt-0.5">
              There is no junction &quot;{junctionId}&quot;. Choose one above or create it.
            </p>
          </div>
        </Alert>
      );
    }
    return <ErrorBanner error={query.error} title="Could not load the junction" />;
  }

  return (
    <LiveView
      snapshot={query.data}
      receivedAt={query.dataUpdatedAt}
      stale={query.isError}
      error={query.error}
    />
  );
}

/** Exported for tests: renders a snapshot exactly as the polled view does. */
export function LiveView({
  snapshot,
  receivedAt,
  stale,
  error = null,
}: {
  snapshot: JunctionSnapshot;
  receivedAt: number;
  stale: boolean;
  error?: Error | null;
}) {
  const serverNow = useServerNow(snapshot.server_time, receivedAt, stale);
  const sinceSnapshot = serverNow - Date.parse(snapshot.server_time);
  const greenElapsedMs =
    snapshot.scheduling.green_elapsed_ms === null
      ? null
      : snapshot.scheduling.green_elapsed_ms + sinceSnapshot;
  const mode = MODE_LABELS[snapshot.mode];

  return (
    <div className="flex flex-col gap-4">
      {stale && error && <ErrorBanner error={error} />}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
            {snapshot.junction_id}
          </p>
          <h1 className="text-2xl font-semibold text-zinc-900">{snapshot.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <motion.div
            key={snapshot.mode}
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.25 }}
          >
            <Badge tone={mode.tone} className="px-3 py-1 text-sm" title={mode.hint}>
              {mode.label} mode
            </Badge>
          </motion.div>
          <LiveIndicator stale={stale} receivedAt={receivedAt} />
        </div>
      </div>

      <JunctionBanners banners={bannersFor(snapshot, serverNow)} />

      <div
        data-stale={stale || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-300',
          stale && 'opacity-50 saturate-50',
        )}
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Card className="overflow-hidden">
            <CardHeader className="border-b border-zinc-100 bg-gradient-to-b from-white to-slate-50/60">
              <CardTitle>Intersection</CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="mx-auto max-w-[30rem]">
                <IntersectionGraphic snapshot={snapshot} />
              </div>
              <Legend />
            </CardContent>
          </Card>

          <div className="flex flex-col gap-4">
            <SignalStateCard snapshot={snapshot} serverNow={serverNow} />
            <ControllerCard snapshot={snapshot} />
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <ApproachTable snapshot={snapshot} />
          <SchedulingPanel snapshot={snapshot} greenElapsedMs={greenElapsedMs} />
        </div>
      </div>

      <ConsoleControls snapshot={snapshot} serverNow={serverNow} />
    </div>
  );
}

function LiveIndicator({ stale, receivedAt }: { stale: boolean; receivedAt: number }) {
  if (stale) {
    return (
      <Badge tone="warn">
        Out of date — last received {new Date(receivedAt).toLocaleTimeString()}
      </Badge>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-600">
      <motion.span
        aria-hidden="true"
        className="inline-flex"
        animate={{ opacity: [1, 0.35, 1] }}
        transition={{ duration: 2, repeat: Infinity }}
      >
        <RadioIcon className="size-3.5 text-emerald-600" />
      </motion.span>
      Live · updates every second
    </span>
  );
}

function SignalStateCard({
  snapshot,
  serverNow,
}: {
  snapshot: JunctionSnapshot;
  serverNow: number;
}) {
  const sync = SYNC_LABELS[snapshot.sync_status];
  const pending = snapshot.pending_command;
  const actualFor =
    snapshot.actual.since === null ? null : serverNow - Date.parse(snapshot.actual.since);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Signal state</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-3 text-sm">
          <Row term="Actual (confirmed)">
            <span className="font-semibold">{ASPECT_LABELS[snapshot.actual.aspect]}</span>
            {actualFor !== null && (
              <span className="text-zinc-500"> · for {formatDuration(actualFor)}</span>
            )}
          </Row>
          <Row term="Desired (commanded)">
            <span
              className={cn(
                'font-semibold',
                snapshot.desired.aspect !== snapshot.actual.aspect && 'text-sky-800',
              )}
            >
              {ASPECT_LABELS[snapshot.desired.aspect]}
            </span>
          </Row>
          <Row term="Goal">
            {ASPECT_LABELS[snapshot.goal.aspect]}
            <span className="text-zinc-500">
              {' '}
              · set by {GOAL_SOURCE_LABELS[snapshot.goal.source]}
            </span>
          </Row>
          <Row term="Synchronisation">
            <Badge tone={sync.tone} title={sync.hint}>
              {sync.label}
            </Badge>
          </Row>
        </dl>
        <AnimatePresence initial={false}>
          {pending && (
            <motion.div
              key={pending.command_id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25 }}
              className="overflow-hidden"
            >
              <PendingCommand pending={pending} serverNow={serverNow} />
            </motion.div>
          )}
        </AnimatePresence>
      </CardContent>
    </Card>
  );
}

function PendingCommand({
  pending,
  serverNow,
}: {
  pending: NonNullable<JunctionSnapshot['pending_command']>;
  serverNow: number;
}) {
  const issued = Date.parse(pending.issued_at);
  const deadline = Date.parse(pending.ack_deadline);
  const remaining = Math.max(0, deadline - serverNow);
  const share = deadline > issued ? remaining / (deadline - issued) : 0;

  return (
    <div className="mt-4 rounded-md border border-sky-100 bg-gradient-to-b from-sky-50/70 to-white p-3">
      <p className="text-sm font-medium text-sky-950">
        Waiting for the controller to confirm {ASPECT_LABELS[pending.target]}
      </p>
      <p className="mt-0.5 text-xs text-sky-900/80 tabular-nums">
        Acknowledgement due in {(remaining / 1000).toFixed(1)} s — otherwise fail-safe
      </p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sky-100" aria-hidden="true">
        <motion.div
          className="h-full rounded-full bg-sky-600/70"
          initial={false}
          animate={{ width: `${String(share * 100)}%` }}
          transition={{ duration: 0.25, ease: 'linear' }}
        />
      </div>
    </div>
  );
}

function ControllerCard({ snapshot }: { snapshot: JunctionSnapshot }) {
  const controller = CONTROLLER_LABELS[snapshot.controller_status];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Controller</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-3 text-sm">
          <Row term="Status">
            <Badge tone={controller.tone}>{controller.label}</Badge>
            <span className="ml-2 text-xs text-zinc-500">{controller.hint}</span>
          </Row>
          <Row term="Clearance timing">
            <span className="tabular-nums">
              yellow {formatDuration(snapshot.config.yellow_ms)} · all-red{' '}
              {formatDuration(snapshot.config.all_red_ms)}
            </span>
          </Row>
        </dl>
      </CardContent>
    </Card>
  );
}

const COLOUR_DOT: Record<SignalColour, string> = {
  RED: 'bg-[var(--signal-red)]',
  YELLOW: 'bg-[var(--signal-yellow)]',
  GREEN: 'bg-[var(--signal-green)]',
  UNKNOWN: 'border border-dashed border-zinc-400 bg-zinc-200',
};

function ColourCell({ colour }: { colour: SignalColour }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className={cn('size-2.5 rounded-full', COLOUR_DOT[colour])} />
      {COLOUR_LABELS[colour]}
    </span>
  );
}

function ApproachTable({ snapshot }: { snapshot: JunctionSnapshot }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Approaches</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Signals and waiting vehicles per approach</caption>
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
              <th scope="col" className="py-2 pr-3 font-medium">
                Approach
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Actual
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                Commanded
              </th>
              <th scope="col" className="py-2 pr-3 text-right font-medium">
                Waiting
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Emergency
              </th>
            </tr>
          </thead>
          <tbody>
            {DIRECTIONS.map((direction) => {
              const queue = snapshot.queues[direction];
              return (
                <tr key={direction} className="border-b border-zinc-100 last:border-0">
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-zinc-900">
                    {DIRECTION_LABELS[direction]}
                  </th>
                  <td className="py-2 pr-3">
                    <ColourCell colour={snapshot.actual.signals[direction]} />
                  </td>
                  <td className="py-2 pr-3">
                    <ColourCell colour={snapshot.desired.signals[direction]} />
                  </td>
                  <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                    <AnimatedNumber value={queue.count} />
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {queue.emergency_count > 0 ? (
                      <Badge tone="warn">{queue.emergency_count}</Badge>
                    ) : (
                      <span className="text-zinc-400">0</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** A count that slides when it changes, so queue movement is noticeable at a glance. */
function AnimatedNumber({ value }: { value: number }) {
  return (
    <span className="relative inline-flex overflow-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={value}
          initial={{ y: '-60%', opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: '60%', opacity: 0 }}
          transition={{ duration: 0.25 }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function Legend() {
  return (
    <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-zinc-600">
      <li>Lamps: colour confirmed by the controller</li>
      <li>Small dot: colour commanded (ringed while unconfirmed)</li>
      <li>“?”: actual state unknown — treated as unsafe</li>
      <li>Moving outline: command awaiting acknowledgement</li>
      <li>Red-edged chip: emergency vehicle</li>
    </ul>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-zinc-500">{term}</dt>
      <dd className="text-zinc-900">{children}</dd>
    </div>
  );
}

function LiveViewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading junction" className="flex flex-col gap-4">
      <Skeleton className="h-8 w-64" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="aspect-square w-full max-w-[30rem]" />
        <Skeleton className="h-64 w-full" />
      </div>
    </div>
  );
}
