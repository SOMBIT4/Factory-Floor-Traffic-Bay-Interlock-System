'use client';

import { HandIcon, RotateCcwIcon } from 'lucide-react';
import { useState } from 'react';

import { AXIS_LABELS, OUTCOME_LABELS } from '@/components/console/status-labels';
import { ActionResult, PanelSection, useFeedback } from '@/components/controls/control-kit';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Label } from '@/components/ui/primitives';
import { sendOperatorCommand } from '@/lib/api/endpoints';
import type { Axis, JunctionSnapshot, OperatorCommandRequest } from '@/lib/api/schemas';
import { newId, useConsoleAction } from '@/lib/console-actions';
import { OPERATOR_ID_PATTERN, setOperatorId, useOperatorId } from '@/lib/console-store';

const AXIS_DIRECTION = { NS: 'NORTH', EW: 'EAST' } as const;
const MIN_DURATION_S = 10;
const MAX_DURATION_S = 900;

/** Manual override and return to automatic / fault reset (UI-009). */
export function OperatorPanel({ snapshot }: { snapshot: JunctionSnapshot }) {
  const junctionId = snapshot.junction_id;
  const savedOperatorId = useOperatorId();
  const [operatorDraft, setOperatorDraft] = useState<string | null>(null);
  const [duration, setDuration] = useState('120');
  const { feedback, run } = useFeedback();
  const command = useConsoleAction(junctionId, (request: OperatorCommandRequest) =>
    sendOperatorCommand(junctionId, request),
  );

  const operatorId = operatorDraft ?? savedOperatorId;
  const operatorValid = OPERATOR_ID_PATTERN.test(operatorId);
  const durationSeconds = Number(duration);
  const durationValid =
    Number.isInteger(durationSeconds) &&
    durationSeconds >= MIN_DURATION_S &&
    durationSeconds <= MAX_DURATION_S;
  const busy = command.isPending;
  const degraded = snapshot.mode === 'DEGRADED';

  function holdGreen(axis: Axis) {
    void run(
      () =>
        command.mutateAsync({
          command_id: newId(),
          type: 'MANUAL_GREEN_REQUEST',
          direction: AXIS_DIRECTION[axis],
          duration_seconds: durationSeconds,
          operator_id: operatorId,
        }),
      (result) => ({
        tone: 'ok',
        text: `${OUTCOME_LABELS[result.outcome] ?? result.outcome}: ${AXIS_LABELS[axis]} green for ${String(durationSeconds)} s`,
        detail: 'The change still runs through yellow and all-red clearance.',
      }),
    );
  }

  function returnToAutomatic() {
    void run(
      () =>
        command.mutateAsync({
          command_id: newId(),
          type: 'RETURN_TO_AUTOMATIC',
          operator_id: operatorId,
          reason: degraded ? 'Fault reset from the operator console' : 'Operator console',
        }),
      (result) => ({
        tone: 'ok',
        text: OUTCOME_LABELS[result.outcome] ?? result.outcome,
        detail: `Mode now ${result.mode.toLowerCase()}`,
      }),
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Operator</CardTitle>
        <p className="text-xs text-zinc-500">
          Intents only: the backend decides whether and how the signals change.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="operator-id">Operator id (recorded in the audit log)</Label>
          <Input
            id="operator-id"
            value={operatorId}
            aria-invalid={operatorValid ? undefined : true}
            onChange={(event) => {
              setOperatorDraft(event.target.value);
              if (OPERATOR_ID_PATTERN.test(event.target.value)) setOperatorId(event.target.value);
            }}
          />
          {!operatorValid && (
            <p className="text-xs text-red-700">1–64 characters: letters, digits, . _ : @ -</p>
          )}
        </div>

        <PanelSection title="Manual override">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex w-28 flex-col gap-1.5">
              <Label htmlFor="manual-duration">Duration (s)</Label>
              <Input
                id="manual-duration"
                type="number"
                min={MIN_DURATION_S}
                max={MAX_DURATION_S}
                value={duration}
                aria-invalid={durationValid ? undefined : true}
                onChange={(event) => {
                  setDuration(event.target.value);
                }}
              />
            </div>
            {(['NS', 'EW'] as const).map((axis) => (
              <Button
                key={axis}
                variant="outline"
                disabled={busy || !operatorValid || !durationValid}
                onClick={() => {
                  holdGreen(axis);
                }}
              >
                <HandIcon aria-hidden="true" />
                Hold {AXIS_LABELS[axis]} green
              </Button>
            ))}
          </div>
          {!durationValid && (
            <p className="text-xs text-red-700">
              Duration must be {MIN_DURATION_S}–{MAX_DURATION_S} whole seconds.
            </p>
          )}
        </PanelSection>

        <PanelSection title={degraded ? 'Fault reset' : 'Automatic mode'}>
          <Button
            variant={degraded ? 'destructive' : 'outline'}
            className="self-start"
            disabled={busy || !operatorValid}
            onClick={returnToAutomatic}
          >
            <RotateCcwIcon aria-hidden="true" />
            {degraded ? 'Reset fault (return to automatic)' : 'Return to automatic'}
          </Button>
          {degraded && (
            <p className="text-xs text-zinc-500">
              Accepted only when the controller is online, all-red is confirmed and no command is
              pending.
            </p>
          )}
        </PanelSection>

        <ActionResult feedback={feedback} />
      </CardContent>
    </Card>
  );
}
