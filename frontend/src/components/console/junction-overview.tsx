import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import type { JunctionSummary } from '@/lib/api/schemas';

import { ASPECT_LABELS, CONTROLLER_LABELS, MODE_LABELS, SYNC_LABELS } from './status-labels';

/**
 * Summary of one junction from the polled list (mode, signals, controller, queue).
 * When the latest refresh failed, the last known values stay visible but are clearly marked as
 * out of date: an operator must never mistake a stale "Online / In sync" for the current state.
 */
export function JunctionOverview({
  junction,
  receivedAt,
  stale = false,
}: {
  junction: JunctionSummary;
  /** When the console last received this data (epoch ms). */
  receivedAt: number;
  stale?: boolean;
}) {
  const mode = MODE_LABELS[junction.mode];
  const controller = CONTROLLER_LABELS[junction.controller_status];
  const sync = SYNC_LABELS[junction.sync_status];

  return (
    <Card aria-labelledby="junction-title" data-stale={stale || undefined}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
            {junction.junction_id}
          </p>
          {stale && (
            <Badge tone="warn">
              Out of date — last received {new Date(receivedAt).toLocaleTimeString()}
            </Badge>
          )}
        </div>
        <CardTitle id="junction-title" className="text-xl">
          {junction.name}
        </CardTitle>
      </CardHeader>
      <CardContent className={stale ? 'opacity-50' : undefined}>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <Item term="Mode" hint={mode.hint}>
            <Badge tone={mode.tone}>{mode.label}</Badge>
          </Item>
          <Item term="Controller" hint={controller.hint}>
            <Badge tone={controller.tone}>{controller.label}</Badge>
          </Item>
          <Item term="Synchronisation" hint={sync.hint}>
            <Badge tone={sync.tone}>{sync.label}</Badge>
          </Item>
          <Item term="Desired signals">{ASPECT_LABELS[junction.desired_aspect]}</Item>
          <Item term="Actual signals (confirmed)">{ASPECT_LABELS[junction.actual_aspect]}</Item>
          <Item term="Vehicles waiting">
            <span className="text-lg font-semibold tabular-nums">{junction.queued_vehicles}</span>
          </Item>
        </dl>
        <p className="mt-4 text-xs text-zinc-500">
          Last change on the junction{' '}
          <time dateTime={junction.updated_at}>
            {new Date(junction.updated_at).toLocaleString()}
          </time>
          {' · '}received {new Date(receivedAt).toLocaleTimeString()}
        </p>
      </CardContent>
    </Card>
  );
}

function Item({
  term,
  hint,
  children,
}: {
  term: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-zinc-500">{term}</dt>
      <dd className="text-zinc-900">{children}</dd>
      {hint && <dd className="text-xs text-zinc-500">{hint}</dd>}
    </div>
  );
}
