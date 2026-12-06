import type { JunctionRecord } from '../../application/ports/junction-repository.js';
import { signalsForAspect } from '../../domain/junction/junction.js';
import type { JunctionSnapshot, JunctionSummary } from '../validators/junction.schemas.js';

export function toJunctionSnapshot(junction: JunctionRecord, serverTime: Date): JunctionSnapshot {
  const { state, timing } = junction;
  return {
    junction_id: junction.id,
    name: junction.name,
    config: {
      yellow_ms: timing.yellowMs,
      all_red_ms: timing.allRedMs,
      min_green_ms: timing.minGreenMs,
      max_green_ms: timing.maxGreenMs,
    },
    mode: state.mode,
    desired: {
      aspect: state.desiredAspect,
      signals: signalsForAspect(state.desiredAspect),
      since: state.desiredSince.toISOString(),
    },
    actual: {
      aspect: state.actualAspect,
      signals: signalsForAspect(state.actualAspect),
      since: state.actualSince?.toISOString() ?? null,
    },
    controller_status: state.controllerStatus,
    sync_status: state.syncStatus,
    fault_reason: state.faultReason,
    revision: state.revision,
    created_at: junction.createdAt.toISOString(),
    updated_at: latest(junction.updatedAt, state.updatedAt).toISOString(),
    server_time: serverTime.toISOString(),
  };
}

export function toJunctionSummary(junction: JunctionRecord): JunctionSummary {
  const { state } = junction;
  return {
    junction_id: junction.id,
    name: junction.name,
    mode: state.mode,
    desired_aspect: state.desiredAspect,
    actual_aspect: state.actualAspect,
    controller_status: state.controllerStatus,
    sync_status: state.syncStatus,
    updated_at: latest(junction.updatedAt, state.updatedAt).toISOString(),
  };
}

function latest(a: Date, b: Date): Date {
  return a.getTime() >= b.getTime() ? a : b;
}
