'use client';

import { CheckIcon, PlugZapIcon, UnplugIcon, XIcon } from 'lucide-react';

import { ASPECT_LABELS, OUTCOME_LABELS } from '@/components/console/status-labels';
import {
  ActionResult,
  PanelSection,
  Segmented,
  useFeedback,
} from '@/components/controls/control-kit';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/primitives';
import { sendControllerFeedback, updateSimulator } from '@/lib/api/endpoints';
import { useSimulator } from '@/lib/api/hooks';
import type { JunctionSnapshot, SimulatorResponse, SimulatorUpdate } from '@/lib/api/schemas';
import { useConsoleAction } from '@/lib/console-actions';

const MODE_OPTIONS = [
  { value: 'AUTO_ACK', label: 'Auto-acknowledge' },
  { value: 'MANUAL_ACK', label: 'Manual acknowledge' },
] as const;

const FAILURES: { value: Exclude<SimulatorResponse, 'ACK'>; label: string; help: string }[] = [
  { value: 'NACK', label: 'NACK', help: 'rejects the next command' },
  { value: 'NO_RESPONSE', label: 'No response', help: 'stays silent (3 s timeout)' },
  { value: 'MISREPORT', label: 'Misreport', help: 'reports the wrong signals' },
];

/** The simulated PLC: online/offline, ACK mode, failure injection, manual ACK/NACK (UI-010). */
export function ControllerPanel({
  snapshot,
  serverNow,
}: {
  snapshot: JunctionSnapshot;
  serverNow: number;
}) {
  const junctionId = snapshot.junction_id;
  const simulator = useSimulator(junctionId);
  const { feedback, run } = useFeedback();
  const configure = useConsoleAction(junctionId, (update: SimulatorUpdate) =>
    updateSimulator(junctionId, update),
  );
  const respond = useConsoleAction(junctionId, sendControllerFeedback);

  const state = simulator.data;
  const pending = snapshot.pending_command;
  const busy = configure.isPending || respond.isPending || !state;
  const manualAck = state?.mode === 'MANUAL_ACK';
  const remaining = pending ? Math.max(0, Date.parse(pending.ack_deadline) - serverNow) : 0;

  function apply(update: SimulatorUpdate, text: string) {
    void run(
      () => configure.mutateAsync(update),
      () => ({ tone: 'ok', text }),
    );
  }

  function answer(status: 'ACK' | 'NACK') {
    if (!pending) return;
    void run(
      () =>
        respond.mutateAsync({
          junction_id: junctionId,
          command_id: pending.command_id,
          status,
          reason: 'Operator console (manual acknowledge)',
        }),
      (result) => ({
        tone: 'ok',
        text: `${status} sent: ${OUTCOME_LABELS[result.result] ?? result.result}`,
        detail: result.command_id ?? undefined,
      }),
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Controller (simulated PLC)</CardTitle>
        <p className="text-xs text-zinc-500">
          Stands in for the junction&apos;s PLC. Every fault here makes the backend fail safe.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {state ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={state.online ? 'ok' : 'danger'}>
              {state.online ? 'Online' : 'Offline'}
            </Badge>
            <Badge tone="neutral">
              {state.mode === 'AUTO_ACK' ? 'Auto-acknowledge' : 'Manual acknowledge'}
            </Badge>
            <span className="text-zinc-600">
              Showing {state.displayed_aspect ? ASPECT_LABELS[state.displayed_aspect] : 'nothing'} ·{' '}
              {state.latency_ms} ms response
            </span>
            {state.next_response && state.next_response !== 'ACK' && (
              <Badge tone="warn">Armed: {state.next_response} on next command</Badge>
            )}
          </div>
        ) : (
          <p className="text-sm text-zinc-500">Loading controller…</p>
        )}

        <PanelSection title="Connection">
          <Button
            variant={state?.online === false ? 'default' : 'outline'}
            className="self-start"
            disabled={busy}
            onClick={() => {
              if (state?.online === false) {
                apply({ online: true }, 'Controller back online: the fail-safe descent continues.');
              } else {
                apply({ online: false }, 'Controller offline: the junction goes to fail-safe.');
              }
            }}
          >
            {state?.online === false ? (
              <PlugZapIcon aria-hidden="true" />
            ) : (
              <UnplugIcon aria-hidden="true" />
            )}
            {state?.online === false ? 'Come online' : 'Go offline'}
          </Button>
        </PanelSection>

        <PanelSection title="Acknowledgements">
          <Segmented
            label="Acknowledgement mode"
            options={MODE_OPTIONS}
            value={state?.mode ?? 'AUTO_ACK'}
            disabled={busy}
            onChange={(mode) => {
              apply(
                { mode },
                mode === 'MANUAL_ACK'
                  ? 'Manual acknowledge: answer each command below within 3 s.'
                  : 'Auto-acknowledge: the controller confirms every command.',
              );
            }}
          />
          <div className="rounded-md border border-zinc-200 bg-zinc-50/60 p-3 text-sm">
            {pending ? (
              <>
                <p className="font-medium text-zinc-900">
                  Pending: {ASPECT_LABELS[pending.target]}
                  <span className="ml-2 font-normal text-zinc-600 tabular-nums">
                    {(remaining / 1000).toFixed(1)} s left
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy || !manualAck}
                    onClick={() => {
                      answer('ACK');
                    }}
                  >
                    <CheckIcon aria-hidden="true" />
                    ACK
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy || !manualAck}
                    onClick={() => {
                      answer('NACK');
                    }}
                  >
                    <XIcon aria-hidden="true" />
                    NACK
                  </Button>
                </div>
                {!manualAck && (
                  <p className="mt-1.5 text-xs text-zinc-500">
                    Auto-acknowledge answers automatically; switch to manual to answer yourself.
                  </p>
                )}
              </>
            ) : (
              <p className="text-zinc-500">No command waiting for acknowledgement.</p>
            )}
          </div>
        </PanelSection>

        <PanelSection title="Inject a failure on the next command">
          <div className="flex flex-wrap gap-2">
            {FAILURES.map((failure) => (
              <Button
                key={failure.value}
                size="sm"
                variant="outline"
                disabled={busy}
                title={failure.help}
                onClick={() => {
                  apply(
                    { next_response: failure.value },
                    `Armed: the controller ${failure.help} (fires on the next signal change).`,
                  );
                }}
              >
                {failure.label}
              </Button>
            ))}
            {state?.next_response && state.next_response !== 'ACK' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  apply({ next_response: null }, 'Failure disarmed.');
                }}
              >
                Disarm
              </Button>
            )}
          </div>
        </PanelSection>

        <ActionResult feedback={feedback} />
      </CardContent>
    </Card>
  );
}
