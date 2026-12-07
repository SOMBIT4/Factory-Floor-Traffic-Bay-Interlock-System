'use client';

import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2Icon, XCircleIcon, ZapIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useState } from 'react';

import { ErrorBanner } from '@/components/console/error-banner';
import { ASPECT_LABELS, OUTCOME_LABELS } from '@/components/console/status-labels';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { getJunctionSnapshot, sendTelemetry } from '@/lib/api/endpoints';
import { queryKeys } from '@/lib/api/hooks';
import type { JunctionSnapshot } from '@/lib/api/schemas';
import { clearanceEvent, serverNowIso } from '@/lib/console-actions';
import {
  trackVehicle,
  untrackVehicle,
  useOperatorId,
  type TrackedVehicle,
} from '@/lib/console-store';
import {
  aspectSequence,
  buildStressPlan,
  evaluateStress,
  fireConcurrently,
  type StressCheck,
  type StressResult,
} from '@/lib/stress-test';
import { cn } from '@/lib/utils';

const WATCH_SAMPLES = 20;
const WATCH_INTERVAL_MS = 500;

type Phase = 'idle' | 'firing' | 'watching' | 'done';

interface Run {
  results: StressResult[];
  checks: StressCheck[];
  sequence: string[];
  vehicles: TrackedVehicle[];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 1-click Concurrent Stress Test (UI-011): five real parallel requests and a verdict. */
export function StressTestPanel({ snapshot }: { snapshot: JunctionSnapshot }) {
  const junctionId = snapshot.junction_id;
  const queryClient = useQueryClient();
  const operatorId = useOperatorId();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [run, setRun] = useState<Run | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [cleaning, setCleaning] = useState(false);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.snapshot(junctionId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.junctions }),
    ]);

  async function start() {
    setFailure(null);
    setRun(null);
    setProgress(0);
    try {
      const before = await getJunctionSnapshot(junctionId);
      const plan = buildStressPlan(junctionId, serverNowIso(queryClient, junctionId), operatorId);

      setPhase('firing');
      const results = await fireConcurrently(plan.requests);
      const after = await getJunctionSnapshot(junctionId);
      for (const vehicle of plan.vehicles) trackVehicle(junctionId, vehicle);
      void refresh();
      setRun({ results, checks: [], sequence: [], vehicles: plan.vehicles });

      setPhase('watching');
      const samples: JunctionSnapshot[] = [];
      for (let index = 0; index < WATCH_SAMPLES; index++) {
        await sleep(WATCH_INTERVAL_MS);
        samples.push(await getJunctionSnapshot(junctionId));
        setProgress((index + 1) / WATCH_SAMPLES);
      }

      setRun({
        results,
        checks: evaluateStress({ results, before, after, samples }),
        sequence: aspectSequence([before, after, ...samples]),
        vehicles: plan.vehicles,
      });
      setPhase('done');
    } catch (error) {
      setFailure(error);
      setPhase('idle');
    }
  }

  async function cleanUp(vehicles: TrackedVehicle[]) {
    setCleaning(true);
    try {
      for (const vehicle of vehicles) {
        const response = await sendTelemetry(
          clearanceEvent({
            junctionId,
            vehicleId: vehicle.vehicle_id,
            vehicleType: vehicle.vehicle_type,
            direction: vehicle.direction,
            timestamp: serverNowIso(queryClient, junctionId),
          }),
        );
        if (response.outcome !== 'IGNORED_STALE') untrackVehicle(junctionId, vehicle.vehicle_id);
      }
      setRun((current) => (current ? { ...current, vehicles: [] } : current));
    } catch (error) {
      setFailure(error);
    } finally {
      setCleaning(false);
      void refresh();
    }
  }

  const running = phase === 'firing' || phase === 'watching';
  const passed = run?.checks.every((check) => check.passed) ?? false;
  const fastestStart = run ? Math.max(...run.results.map((r) => r.startedAtMs)) : 0;

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <CardTitle>Concurrent stress test</CardTitle>
          <p className="max-w-2xl text-xs text-zinc-500">
            Fires five requests at the same instant: a truck from North, an emergency vehicle from
            East, a manual North–South override, the truck&apos;s event again (duplicate) and a
            forklift from West. The backend must stay consistent whatever order they land in.
          </p>
        </div>
        <Button onClick={() => void start()} disabled={running} className="shrink-0">
          <ZapIcon aria-hidden="true" />
          {running ? 'Running…' : 'Run concurrent stress test'}
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {failure !== null && <ErrorBanner error={failure} title="Stress test interrupted" />}

        <AnimatePresence initial={false}>
          {running && (
            <motion.div
              key="progress"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <p className="text-sm text-zinc-700">
                {phase === 'firing'
                  ? 'Firing 5 requests in parallel…'
                  : `Watching the junction for ${String((WATCH_SAMPLES * WATCH_INTERVAL_MS) / 1000)} s to check every transition…`}
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-200">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-slate-500 to-slate-700"
                  animate={{
                    width: `${String(Math.max(phase === 'firing' ? 0.05 : progress, 0.05) * 100)}%`,
                  }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {run && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="pb-2 text-left text-xs text-zinc-500">
                  All five started within {fastestStart.toFixed(1)} ms of each other.
                </caption>
                <thead>
                  <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Request
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      HTTP
                    </th>
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Result
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Time
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {run.results.map((result, index) => (
                    <motion.tr
                      key={result.key}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: index * 0.06, duration: 0.2 }}
                      className="border-b border-zinc-100 last:border-0"
                    >
                      <th scope="row" className="py-2 pr-3 text-left font-normal text-zinc-900">
                        {result.label}
                      </th>
                      <td className="py-2 pr-3 tabular-nums">
                        <Badge
                          tone={
                            result.status === null ? 'danger' : result.status >= 400 ? 'warn' : 'ok'
                          }
                        >
                          {result.status ?? '—'}
                        </Badge>
                      </td>
                      <td className="py-2 pr-3 text-zinc-700">
                        {OUTCOME_LABELS[result.outcome] ?? result.outcome}
                        {result.duplicate && (
                          <span className="ml-1 text-xs text-zinc-500">(duplicate)</span>
                        )}
                      </td>
                      <td className="py-2 text-right text-zinc-600 tabular-nums">
                        {Math.round(result.durationMs)} ms
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3">
              {phase === 'done' ? (
                <>
                  <motion.div
                    initial={{ opacity: 0, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      'rounded-md border px-3 py-2 text-sm font-semibold',
                      passed
                        ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 to-white text-emerald-900'
                        : 'border-red-200 bg-gradient-to-r from-red-50 to-white text-red-900',
                    )}
                  >
                    {passed
                      ? 'Consistent: every check passed'
                      : 'Inconsistency detected: see the failed check'}
                  </motion.div>
                  <ul className="flex flex-col gap-2">
                    {run.checks.map((check, index) => (
                      <motion.li
                        key={check.label}
                        initial={{ opacity: 0, x: -4 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: index * 0.08 }}
                        className="flex gap-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0"
                      >
                        {check.passed ? (
                          <CheckCircle2Icon aria-label="passed" className="text-emerald-600" />
                        ) : (
                          <XCircleIcon aria-label="failed" className="text-red-600" />
                        )}
                        <div>
                          <p className="font-medium text-zinc-900">{check.label}</p>
                          <p className="text-xs text-zinc-600">{check.explanation}</p>
                        </div>
                      </motion.li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-600">
                    <span className="font-medium">Confirmed signals:</span>
                    {run.sequence.map((aspect, index) => (
                      <Fragment key={`${aspect}-${String(index)}`}>
                        {index > 0 && <span aria-hidden="true">→</span>}
                        <Badge tone="neutral">
                          {ASPECT_LABELS[aspect as keyof typeof ASPECT_LABELS]}
                        </Badge>
                      </Fragment>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-zinc-500">Responses received; checking transitions…</p>
              )}
              {run.vehicles.length > 0 && phase === 'done' && (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  disabled={cleaning}
                  onClick={() => void cleanUp(run.vehicles)}
                >
                  {cleaning ? 'Clearing…' : 'Clean up: clear the 3 test vehicles'}
                </Button>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
