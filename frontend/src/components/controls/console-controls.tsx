'use client';

import { ControllerPanel } from '@/components/controls/controller-panel';
import { OperatorPanel } from '@/components/controls/operator-panel';
import { StressTestPanel } from '@/components/controls/stress-test-panel';
import { TrafficPanel } from '@/components/controls/traffic-panel';
import type { JunctionSnapshot } from '@/lib/api/schemas';

/** Operator control and simulation panel (assessment §4.2). */
export function ConsoleControls({
  snapshot,
  serverNow,
}: {
  snapshot: JunctionSnapshot;
  serverNow: number;
}) {
  return (
    <section aria-labelledby="controls-title" className="flex flex-col gap-3">
      <div>
        <h2 id="controls-title" className="text-lg font-semibold text-zinc-900">
          Controls
        </h2>
        <p className="text-sm text-zinc-600">
          Every control sends an intent to the backend; the view above shows what it decided.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <TrafficPanel junctionId={snapshot.junction_id} />
        <div className="flex flex-col gap-4">
          <OperatorPanel snapshot={snapshot} />
          <ControllerPanel snapshot={snapshot} serverNow={serverNow} />
        </div>
        <StressTestPanel snapshot={snapshot} />
      </div>
    </section>
  );
}
