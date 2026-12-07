'use client';

import { useQueryClient } from '@tanstack/react-query';
import { AmbulanceIcon, CarFrontIcon, XIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';

import { DIRECTION_LABELS, OUTCOME_LABELS } from '@/components/console/status-labels';
import {
  ActionResult,
  PanelSection,
  Segmented,
  useFeedback,
} from '@/components/controls/control-kit';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, Input, Label } from '@/components/ui/primitives';
import { sendTelemetry } from '@/lib/api/endpoints';
import {
  DIRECTIONS,
  type Direction,
  type TelemetryEventResponse,
  type VehicleType,
} from '@/lib/api/schemas';
import {
  arrivalEvent,
  clearanceEvent,
  newVehicleId,
  serverNowIso,
  useConsoleAction,
} from '@/lib/console-actions';
import {
  trackVehicle,
  untrackVehicle,
  useTrackedVehicles,
  type TrackedVehicle,
} from '@/lib/console-store';

export const VEHICLE_TYPE_LABELS: Record<VehicleType, string> = {
  TRUCK: 'Truck',
  FORKLIFT: 'Forklift',
  EMPLOYEE_VEHICLE: 'Employee vehicle',
  EMERGENCY: 'Emergency',
};

const DIRECTION_OPTIONS = DIRECTIONS.map((value) => ({ value, label: DIRECTION_LABELS[value] }));
type RegularVehicleType = Exclude<VehicleType, 'EMERGENCY'>;
const TYPE_OPTIONS = (['TRUCK', 'FORKLIFT', 'EMPLOYEE_VEHICLE'] as const).map((value) => ({
  value,
  label: VEHICLE_TYPE_LABELS[value],
}));

const CLEARED_OUTCOMES = new Set([
  'CLEARANCE_RECORDED',
  'ALREADY_CLEARED',
  'CLEARED_WITHOUT_ARRIVAL',
]);

function describe(result: TelemetryEventResponse, what: string) {
  return {
    tone: 'ok' as const,
    text: `${OUTCOME_LABELS[result.outcome] ?? result.outcome}: ${what}`,
    detail: result.duplicate ? 'duplicate event — counted once' : result.vehicle_id,
  };
}

/** Vehicle arrivals, emergency vehicles and clearances (UI-007, UI-008). */
export function TrafficPanel({ junctionId }: { junctionId: string }) {
  const queryClient = useQueryClient();
  const [direction, setDirection] = useState<Direction>('NORTH');
  const [vehicleType, setVehicleType] = useState<RegularVehicleType>('TRUCK');
  const [clearId, setClearId] = useState('');
  const vehicles = useTrackedVehicles(junctionId);
  const { feedback, run } = useFeedback();
  const send = useConsoleAction(junctionId, sendTelemetry);

  async function arrive(type: VehicleType) {
    const vehicleId = newVehicleId(type);
    const timestamp = serverNowIso(queryClient, junctionId);
    const result = await run(
      () =>
        send.mutateAsync(
          arrivalEvent({ junctionId, vehicleId, vehicleType: type, direction, timestamp }),
        ),
      (response) =>
        describe(response, `${VEHICLE_TYPE_LABELS[type]} from ${DIRECTION_LABELS[direction]}`),
    );
    if (result?.outcome === 'ARRIVAL_RECORDED') {
      trackVehicle(junctionId, {
        vehicle_id: vehicleId,
        vehicle_type: type,
        direction,
        arrived_at: result.received_at,
      });
    }
  }

  async function clear(vehicle: TrackedVehicle) {
    const result = await run(
      () =>
        send.mutateAsync(
          clearanceEvent({
            junctionId,
            vehicleId: vehicle.vehicle_id,
            vehicleType: vehicle.vehicle_type,
            direction: vehicle.direction,
            timestamp: serverNowIso(queryClient, junctionId),
          }),
        ),
      (response) => describe(response, vehicle.vehicle_id),
    );
    if (result && CLEARED_OUTCOMES.has(result.outcome))
      untrackVehicle(junctionId, vehicle.vehicle_id);
  }

  async function clearById() {
    const vehicleId = clearId.trim();
    if (!vehicleId) return;
    const timestamp = serverNowIso(queryClient, junctionId);
    const result = await run(
      () =>
        send.mutateAsync({
          ...clearanceEvent({ junctionId, vehicleId, vehicleType, direction, timestamp }),
          // Newer than any sequence another client is likely to have used for this vehicle.
          sequence_no: Math.floor(Date.parse(timestamp) / 1000),
        }),
      (response) => describe(response, vehicleId),
    );
    if (result && CLEARED_OUTCOMES.has(result.outcome)) {
      untrackVehicle(junctionId, vehicleId);
      setClearId('');
    }
  }

  const busy = send.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Traffic</CardTitle>
        <p className="text-xs text-zinc-500">
          Simulates the floor sensors: each click sends one telemetry event.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <PanelSection title="Arrivals">
          <div className="flex flex-wrap gap-4">
            <Segmented
              label="Approach"
              options={DIRECTION_OPTIONS}
              value={direction}
              onChange={setDirection}
            />
            <Segmented
              label="Vehicle type"
              options={TYPE_OPTIONS}
              value={vehicleType}
              onChange={setVehicleType}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void arrive(vehicleType)}>
              <CarFrontIcon aria-hidden="true" />
              Vehicle arrives
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void arrive('EMERGENCY')}
              className="border-red-200 text-red-800 hover:bg-red-50"
            >
              <AmbulanceIcon aria-hidden="true" />
              Emergency vehicle arrives
            </Button>
          </div>
          <ActionResult feedback={feedback} />
        </PanelSection>

        <PanelSection title="Waiting vehicles sent from this console">
          {vehicles.length === 0 ? (
            <p className="text-sm text-zinc-500">None. Arrivals you send appear here to clear.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              <AnimatePresence initial={false}>
                {vehicles.map((vehicle) => (
                  <motion.li
                    key={vehicle.vehicle_id}
                    layout
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 6 }}
                    transition={{ duration: 0.2 }}
                    className="flex items-center justify-between gap-2 rounded-md border border-zinc-100 bg-zinc-50/60 px-3 py-1.5 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-mono text-xs text-zinc-700">{vehicle.vehicle_id}</span>
                      <span className="text-zinc-500">
                        {' '}
                        · {VEHICLE_TYPE_LABELS[vehicle.vehicle_type]} ·{' '}
                        {DIRECTION_LABELS[vehicle.direction]}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void clear(vehicle)}
                      aria-label={`Clear ${vehicle.vehicle_id}`}
                    >
                      <XIcon aria-hidden="true" />
                      Clear
                    </Button>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
          {vehicles.length > 1 && (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              disabled={busy}
              onClick={() => {
                void (async () => {
                  for (const vehicle of vehicles) await clear(vehicle);
                })();
              }}
            >
              Clear all {vehicles.length}
            </Button>
          )}
        </PanelSection>

        <PanelSection title="Clear a vehicle by id">
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void clearById();
            }}
          >
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor="clear-vehicle-id">Vehicle id</Label>
              <Input
                id="clear-vehicle-id"
                value={clearId}
                placeholder="e.g. TRUCK-1 sent from Swagger"
                onChange={(event) => {
                  setClearId(event.target.value);
                }}
              />
            </div>
            <Button type="submit" variant="outline" disabled={busy || clearId.trim() === ''}>
              Clear vehicle
            </Button>
          </form>
          <p className="text-xs text-zinc-500">
            Uses the approach and type selected above; the backend accepts a mismatch and records it
            in the audit log.
          </p>
        </PanelSection>
      </CardContent>
    </Card>
  );
}
