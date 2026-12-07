'use client';

import { motion } from 'motion/react';

import { AXIS_LABELS } from '@/components/console/status-labels';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { AXES, type JunctionSnapshot } from '@/lib/api/schemas';
import { formatDuration } from '@/lib/server-clock';

/**
 * The scheduler's live inputs (README §2): per axis the waiting vehicles, score, oldest wait and
 * starvation, plus the current green's age against minimum and maximum green.
 */
export function SchedulingPanel({
  snapshot,
  greenElapsedMs,
}: {
  snapshot: JunctionSnapshot;
  greenElapsedMs: number | null;
}) {
  const { scheduling, config } = snapshot;
  const topScore = Math.max(scheduling.NS.score, scheduling.EW.score, 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Scheduling</CardTitle>
        <p className="text-xs text-zinc-500">
          {snapshot.mode === 'AUTOMATIC'
            ? 'Points per vehicle = 10 + priority + seconds waited (max 300). Switches need a 20-point lead.'
            : 'The scheduler is paused outside automatic mode; scores are shown for reference.'}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {AXES.map((axis) => {
          const data = scheduling[axis];
          return (
            <div key={axis} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-zinc-900">{AXIS_LABELS[axis]}</span>
                <span className="text-zinc-600 tabular-nums">
                  {data.score} pts · {data.count} waiting
                  {data.oldest_wait_s !== null
                    ? ` · oldest ${formatDuration(data.oldest_wait_s * 1000)}`
                    : ''}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-zinc-200" aria-hidden="true">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-slate-500 to-slate-700"
                  initial={false}
                  animate={{ width: `${String((data.score / topScore) * 100)}%` }}
                  transition={{ duration: 0.5, ease: 'easeOut' }}
                />
              </div>
              {data.starved && (
                <Badge tone="warn" className="self-start">
                  Starved — waited 45 s or more, served next
                </Badge>
              )}
            </div>
          );
        })}

        <GreenTimer
          elapsedMs={greenElapsedMs}
          minGreenMs={config.min_green_ms}
          maxGreenMs={config.max_green_ms}
        />
      </CardContent>
    </Card>
  );
}

function GreenTimer({
  elapsedMs,
  minGreenMs,
  maxGreenMs,
}: {
  elapsedMs: number | null;
  minGreenMs: number;
  maxGreenMs: number;
}) {
  if (elapsedMs === null) {
    return <p className="text-sm text-zinc-500">No confirmed green at the moment.</p>;
  }
  const share = Math.min(1, elapsedMs / maxGreenMs);
  const minShare = minGreenMs / maxGreenMs;
  return (
    <div className="flex flex-col gap-1.5 border-t border-zinc-100 pt-3">
      <div className="flex justify-between text-sm">
        <span className="font-medium text-zinc-900">Current green</span>
        <span className="text-zinc-600 tabular-nums">
          {formatDuration(elapsedMs)} / max {formatDuration(maxGreenMs)}
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-zinc-200" aria-hidden="true">
        <motion.div
          className="h-full rounded-full bg-[var(--signal-green)]"
          initial={false}
          animate={{ width: `${String(share * 100)}%`, opacity: elapsedMs < minGreenMs ? 0.6 : 1 }}
          transition={{ duration: 0.3, ease: 'linear' }}
        />
        <span
          className="absolute top-[-3px] h-[14px] w-0.5 bg-zinc-500"
          style={{ left: `${String(minShare * 100)}%` }}
        />
      </div>
      <p className="text-xs text-zinc-500">
        {elapsedMs < minGreenMs
          ? `Held for the ${formatDuration(minGreenMs)} minimum green (marker).`
          : 'Minimum green reached; the scheduler may switch when the other axis leads.'}
      </p>
    </div>
  );
}
